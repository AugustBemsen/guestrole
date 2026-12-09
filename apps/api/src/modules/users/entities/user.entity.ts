import { Check, Column, Entity, Index } from 'typeorm';
import { CoreEntity } from '../../../common/core.entity';

/**
 * A login. Only creators have accounts (fans and gift recipients never log
 * in), so a user owns at most one creator profile. Emails are stored
 * lowercased.
 */
@Entity('users')
@Check('CHK_users_email_lowercase', '"email" = lower("email")')
export class User extends CoreEntity {
  @Index({ unique: true })
  @Column({ length: 320 })
  email!: string;

  /** argon2 hash. Never selected unless asked for explicitly. */
  @Column({ type: 'text', select: false })
  passwordHash!: string;

  @Column({ type: 'timestamptz', nullable: true })
  emailVerifiedAt!: Date | null;

  @Column({ type: 'varchar', length: 20, nullable: true })
  termsVersionAccepted!: string | null;

  @Column({ type: 'varchar', length: 20, nullable: true })
  guidelinesVersionAccepted!: string | null;

  /** Bumped to revoke every session (password reset, logout everywhere). */
  @Column({ type: 'int', default: 0 })
  sessionVersion!: number;
}
