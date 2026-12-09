import 'reflect-metadata';
import '../src/common/crud.setup';
import type { INestApplication } from '@nestjs/common';
import { ProjectStatus, SpotState } from '@guestrole/shared';
import { DataSource } from 'typeorm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { DomainEvent } from '../src/modules/events/entities/domain-event.entity';
import { Project } from '../src/modules/projects/entities/project.entity';
import {
  InvalidTransitionError,
  PublishBlockedError,
} from '../src/modules/projects/lifecycle.errors';
import { ProjectDeadlineJob } from '../src/modules/projects/project-deadline.job';
import { ProjectLifecycleService } from '../src/modules/projects/project-lifecycle.service';
import { Role } from '../src/modules/roles/entities/role.entity';
import { Spot } from '../src/modules/roles/entities/spot.entity';
import { makeCreator, makeProject, makeRole, occupySpot } from './fixtures';

// GR-5: project lifecycle state machine and the one-active-project rule.
describe('project lifecycle (e2e)', () => {
  let app: INestApplication;
  let db: DataSource;
  let lifecycle: ProjectLifecycleService;

  beforeAll(async () => {
    app = await createApp();
    await app.init();
    db = app.get(DataSource);
    lifecycle = app.get(ProjectLifecycleService);
  });
  afterAll(() => app.close());

  /** A draft that passes every publish check. */
  async function publishableDraft() {
    const creator = await makeCreator(db);
    const project = await makeProject(db, creator.id);
    await makeRole(db, project.id, { totalSpots: 2 });
    return project;
  }

  async function inStatus(status: ProjectStatus) {
    const creator = await makeCreator(db);
    return makeProject(db, creator.id, { status });
  }

  const events = (projectId: string) =>
    db
      .getRepository(DomainEvent)
      .find({ where: { aggregateId: projectId }, order: { createdAt: 'ASC' } });

  it('walks the happy path and records one event per transition', async () => {
    const project = await publishableDraft();
    const published = await lifecycle.publish(project.id);
    expect(published).toMatchObject({ changed: true });
    expect(published.project.status).toBe(ProjectStatus.CastingOpen);
    expect(published.project.publishedAt).toBeInstanceOf(Date);

    expect((await lifecycle.finishCasting(project.id)).project.status).toBe(
      ProjectStatus.InProduction,
    );
    const released = await lifecycle.release(project.id, 'https://example.com/video');
    expect(released.project).toMatchObject({
      status: ProjectStatus.Released,
      releaseUrl: 'https://example.com/video',
    });
    expect((await events(project.id)).map((e) => e.type)).toEqual([
      'project.published',
      'project.casting_finished',
      'project.released',
    ]);
  });

  it.each([ProjectStatus.CastingOpen, ProjectStatus.InProduction])(
    'cancels from %s',
    async (status) => {
      const project = await inStatus(status);
      const { project: cancelled } = await lifecycle.cancel(project.id);
      expect(cancelled.status).toBe(ProjectStatus.Cancelled);
      expect(cancelled.cancelledAt).toBeInstanceOf(Date);
      expect((await events(project.id))[0].payload).toMatchObject({
        from: status,
        trigger: 'creator',
      });
    },
  );

  it.each([
    ['finishCasting', ProjectStatus.Draft],
    ['release', ProjectStatus.Draft],
    ['cancel', ProjectStatus.Draft],
    ['publish', ProjectStatus.InProduction],
    ['release', ProjectStatus.CastingOpen],
    ['deleteDraft', ProjectStatus.CastingOpen],
    ['publish', ProjectStatus.Released],
    ['finishCasting', ProjectStatus.Released],
    ['cancel', ProjectStatus.Released],
    ['publish', ProjectStatus.Cancelled],
    ['finishCasting', ProjectStatus.Cancelled],
    ['release', ProjectStatus.Cancelled],
  ] as const)('rejects %s from %s', async (action, status) => {
    const project = await inStatus(status);
    const call =
      action === 'release'
        ? lifecycle.release(project.id, 'https://example.com')
        : lifecycle[action](project.id);
    await expect(call).rejects.toBeInstanceOf(InvalidTransitionError);
    expect(await events(project.id)).toHaveLength(0);
  });

  it('is idempotent: repeating a transition succeeds without a second event', async () => {
    const project = await inStatus(ProjectStatus.CastingOpen);
    expect((await lifecycle.finishCasting(project.id)).changed).toBe(true);
    expect((await lifecycle.finishCasting(project.id)).changed).toBe(false);
    expect(await events(project.id)).toHaveLength(1);
  });

  it('lists every publish blocker', async () => {
    const creator = await makeCreator(db, { stripeReady: false, slug: null });
    const project = await makeProject(db, creator.id, {
      title: null,
      closesAt: new Date(Date.now() - 1000),
    });
    const err = await lifecycle.publish(project.id).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(PublishBlockedError);
    expect((err as PublishBlockedError).reasons).toEqual(
      expect.arrayContaining([
        { code: 'missing_field', field: 'title' },
        { code: 'closes_at_in_past' },
        { code: 'no_roles' },
        { code: 'stripe_not_ready' },
        { code: 'creator_slug_missing' },
      ]),
    );
    expect((await db.getRepository(Project).findOneByOrFail({ id: project.id })).status).toBe(
      ProjectStatus.Draft,
    );
  });

  it('ignores deleted roles when checking publish', async () => {
    const creator = await makeCreator(db);
    const project = await makeProject(db, creator.id);
    const role = await makeRole(db, project.id);
    await db.getRepository(Role).softDelete(role.id);
    await expect(lifecycle.publish(project.id)).rejects.toMatchObject({
      reasons: [{ code: 'no_roles' }],
    });
  });

  it('runs concurrent finishCasting calls as one transition with one event', async () => {
    const project = await inStatus(ProjectStatus.CastingOpen);
    const results = await Promise.all(
      Array.from({ length: 5 }, () => lifecycle.finishCasting(project.id)),
    );
    expect(results.filter((r) => r.changed)).toHaveLength(1);
    expect(await events(project.id)).toHaveLength(1);
  });

  it('never lets one creator have two active projects', async () => {
    const creator = await makeCreator(db);
    await makeProject(db, creator.id, { status: ProjectStatus.Released });
    const draft = await makeProject(db, creator.id);
    await makeRole(db, draft.id);
    await lifecycle.publish(draft.id);
    // A second draft is refused by the partial unique index while one is active.
    await expect(makeProject(db, creator.id)).rejects.toMatchObject({ code: '23505' });
  });

  it('soft deletes a draft and its roles, and frees the active slot', async () => {
    const project = await publishableDraft();
    expect((await lifecycle.deleteDraft(project.id)).changed).toBe(true);
    expect((await lifecycle.deleteDraft(project.id)).changed).toBe(false);
    expect(await db.getRepository(Project).findOneBy({ id: project.id })).toBeNull();
    expect(await db.getRepository(Role).countBy({ projectId: project.id })).toBe(0);
    await makeProject(db, project.creatorId);
  });

  it('reports sold out only when every spot is sold', async () => {
    const project = await publishableDraft();
    await lifecycle.publish(project.id);
    expect(await lifecycle.isSoldOut(project.id)).toBe(false);

    const role = await db.getRepository(Role).findOneByOrFail({ projectId: project.id });
    const [first, second] = await db.getRepository(Spot).findBy({ roleId: role.id });
    await occupySpot(db, role, first, SpotState.Sold);
    expect(await lifecycle.isSoldOut(project.id)).toBe(false);
    // A held reservation may still come back, so it is not sold out yet.
    await occupySpot(db, role, second, SpotState.Reserved);
    expect(await lifecycle.isSoldOut(project.id)).toBe(false);
    await db.getRepository(Spot).update(second.id, { state: SpotState.Sold });
    expect(await lifecycle.isSoldOut(project.id)).toBe(true);
  });

  it('closes casting at the deadline through the same transition', async () => {
    const creator = await makeCreator(db);
    const due = await makeProject(db, creator.id, {
      status: ProjectStatus.CastingOpen,
      closesAt: new Date(Date.now() - 60_000),
    });
    const closed = await app.get(ProjectDeadlineJob).run();
    expect(closed).toBeGreaterThanOrEqual(1);
    expect((await db.getRepository(Project).findOneByOrFail({ id: due.id })).status).toBe(
      ProjectStatus.InProduction,
    );
    expect((await events(due.id))[0].payload).toMatchObject({ trigger: 'deadline' });
  });
});
