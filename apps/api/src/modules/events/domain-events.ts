import type { EntityManager } from 'typeorm';
import { DomainEvent } from './entities/domain-event.entity';

/** Event types. Keep in sync with consumers (emails, admin). */
export const ProjectEvent = {
  Published: 'project.published',
  CastingFinished: 'project.casting_finished',
  Released: 'project.released',
  Cancelled: 'project.cancelled',
  DraftDeleted: 'project.draft_deleted',
} as const;
export type ProjectEvent = (typeof ProjectEvent)[keyof typeof ProjectEvent];

/** Records an event inside the caller's transaction (outbox pattern). */
export function recordEvent(
  em: EntityManager,
  type: string,
  aggregateType: string,
  aggregateId: string,
  payload: Record<string, unknown> = {},
): Promise<DomainEvent> {
  return em.getRepository(DomainEvent).save({ type, aggregateType, aggregateId, payload });
}
