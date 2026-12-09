import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager, IsNull } from 'typeorm';
import { Creator } from '../creators/creator.entity';
import { ProjectEvent } from '../events/domain-events';
import { DomainEvent } from '../events/entities/domain-event.entity';
import { Project } from '../projects/entities/project.entity';
import { User } from '../users/entities/user.entity';
import { EmailService } from './email.service';

type Handler = (event: DomainEvent, em: EntityManager) => Promise<void>;

/**
 * Turns domain events (GR-5 outbox) into emails after their transaction has
 * committed. Rows are claimed with FOR UPDATE SKIP LOCKED, so several API
 * instances can run it. Sends are idempotent by key, so re-processing an
 * event after a crash never duplicates an email. This is the only outbox
 * consumer for now, so events without an email are marked processed too.
 */
@Injectable()
export class EmailOutboxJob {
  private readonly logger = new Logger(EmailOutboxJob.name);
  private readonly handlers: Partial<Record<string, Handler>> = {
    [ProjectEvent.Published]: (event, em) => this.castingLive(event, em),
  };

  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly emails: EmailService,
  ) {}

  @Cron(CronExpression.EVERY_10_SECONDS, { name: 'email-outbox' })
  async tick(): Promise<void> {
    if (process.env.JOBS_ENABLED === 'false') return;
    await this.run();
  }

  async run(batch = 50): Promise<number> {
    return this.dataSource.transaction(async (em) => {
      const events = await em
        .getRepository(DomainEvent)
        .createQueryBuilder('event')
        .setLock('pessimistic_write')
        .setOnLocked('skip_locked')
        .where({ processedAt: IsNull() })
        .orderBy('event.createdAt', 'ASC')
        .limit(batch)
        .getMany();
      let processed = 0;
      for (const event of events) {
        try {
          await this.handlers[event.type]?.(event, em);
          await em.getRepository(DomainEvent).update(event.id, { processedAt: new Date() });
          processed++;
        } catch (err) {
          // Left unprocessed; retried on the next tick.
          this.logger.error(
            `ALERT outbox event=${event.id} type=${event.type} failed`,
            err as Error,
          );
        }
      }
      return processed;
    });
  }

  /** C-E06 "casting is live" to the creator. */
  private async castingLive(event: DomainEvent, em: EntityManager) {
    const project = await em.getRepository(Project).findOneBy({ id: event.aggregateId });
    if (!project) return;
    const creator = await em.getRepository(Creator).findOne({
      where: { id: project.creatorId },
      select: { id: true, userId: true, slug: true },
    });
    const user = creator && (await em.getRepository(User).findOneBy({ id: creator.userId }));
    if (!creator || !user) return;
    await this.emails.send({
      template: 'C-E06',
      to: user.email,
      idempotencyKey: `project:${project.id}:C-E06:live`,
      data: {
        kind: 'live',
        project: project.title ?? 'Your project',
        castingUrl: this.emails.webUrl(`/${creator.slug ?? ''}`),
        projectUrl: this.emails.webUrl(`/studio/projects/${project.id}`),
      },
    });
  }
}
