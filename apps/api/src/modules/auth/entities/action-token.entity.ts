import { ActionTokenPurpose } from '@guestrole/shared';
import { Column, Entity, Index } from 'typeorm';
import { CoreEntity } from '../../../common/core.entity';

/**
 * Single-use or expiring links (verify email, reset password, order view,
 * gift claim...). Only the SHA-256 of the raw token is stored.
 */
@Entity('action_tokens')
@Index('IDX_action_tokens_subject', ['purpose', 'subjectId'])
export class ActionToken extends CoreEntity {
  @Column({
    type: 'enum',
    enum: Object.values(ActionTokenPurpose),
    enumName: 'action_token_purpose',
  })
  purpose!: ActionTokenPurpose;

  @Index({ unique: true })
  @Column({ length: 64, select: false })
  tokenHash!: string;

  @Column({ type: 'uuid' })
  subjectId!: string;

  @Column({ type: 'timestamptz' })
  expiresAt!: Date;

  @Column({ type: 'timestamptz', nullable: true })
  usedAt!: Date | null;

  @Column({ type: 'timestamptz', nullable: true })
  revokedAt!: Date | null;
}
