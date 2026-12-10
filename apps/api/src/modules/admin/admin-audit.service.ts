import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, type EntityManager } from 'typeorm';
import { AdminAuditLog } from './entities/admin-audit-log.entity';

export type AuditTarget = 'creator' | 'project' | 'order' | 'participant' | 'admin' | 'search';

/**
 * The admin audit log (GR-32). Actions are written in the same transaction as the change they describe, so an
 * action never happens without its row. Views of personal data are logged too (`view.*`, no reason).
 */
@Injectable()
export class AdminAuditService {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  record(
    input: {
      adminUserId: string;
      action: string;
      targetType: AuditTarget;
      targetId: string;
      reason?: string | null;
      details?: Record<string, unknown>;
    },
    em: EntityManager = this.db.manager,
  ): Promise<AdminAuditLog> {
    return em.getRepository(AdminAuditLog).save({
      adminUserId: input.adminUserId,
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId,
      reason: input.reason ?? null,
      details: input.details ?? {},
    });
  }
}
