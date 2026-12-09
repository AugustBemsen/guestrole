import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { CoreEntity } from '../../../common/core.entity';
import { Participant } from './participant.entity';

export interface ConsentScopes {
  likeness: boolean;
  voice: boolean;
  training: boolean;
  /** Understands the video is made with AI tools (GR-13). */
  aiDisclosure?: boolean;
}

/** Append-only consent record. A new consent supersedes, never edits, the old one. */
@Entity('consents')
export class Consent extends CoreEntity {
  @Index()
  @Column({ type: 'uuid' })
  participantId!: string;

  @ManyToOne(() => Participant, { onDelete: 'CASCADE' })
  @JoinColumn()
  participant?: Participant;

  @Column({ length: 20 })
  consentVersion!: string;

  @Column({ type: 'jsonb' })
  scopes!: ConsentScopes;

  @Column({ name: 'age_18_plus' })
  age18Plus!: boolean;

  @Column({ type: 'varchar', length: 20, nullable: true })
  acceptedRefundPolicyVersion!: string | null;

  /** SHA-256 of the IP, never the raw address. */
  @Column({ type: 'varchar', length: 64, nullable: true, select: false })
  ipHash!: string | null;
}
