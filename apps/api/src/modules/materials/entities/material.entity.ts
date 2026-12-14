import { MaterialAccessState } from '@guestrole/shared';
import { Column, Entity, Index, JoinColumn, ManyToOne } from 'typeorm';
import { BaseEntity } from '../../../common/base.entity';
import { Participant } from '../../orders/entities/participant.entity';

/**
 * One uploaded file (photo, voice, extra) in a private bucket. The object key
 * never leaves the API; clients get short-lived signed URLs (GR-12).
 * deleted_at is kept for the abandoned-upload retention job (Q13).
 */
@Entity('materials')
@Index('IDX_materials_participant_slot', ['participantId', 'slot'])
@Index('IDX_materials_scan_queue', ['scanNextAt'], {
  where: `"access_state" = 'pending_scan' AND "deleted_at" IS NULL`,
})
export class Material extends BaseEntity {
  @Column({ type: 'uuid' })
  participantId!: string;

  @ManyToOne(() => Participant, { onDelete: 'CASCADE' })
  @JoinColumn()
  participant?: Participant;

  @Column({ length: 40 })
  slot!: string;

  @Column({ type: 'text', select: false })
  objectKey!: string;

  /** Downscaled private image preview (photos only). */
  @Column({ type: 'text', nullable: true, select: false })
  previewKey!: string | null;

  /** Set when the upload passed the magic-byte check. Unverified rows are never served. */
  @Column({ type: 'timestamptz', nullable: true })
  verifiedAt!: Date | null;

  @Column({ length: 100 })
  mime!: string;

  @Column({ type: 'int' })
  sizeBytes!: number;

  /** Voice recordings (GR-38): length read from the file at confirm. Null for photos. */
  @Column({ type: 'int', nullable: true })
  durationMs!: number | null;

  @Column({ type: 'int', default: 1 })
  version!: number;

  @Column({
    type: 'enum',
    enum: Object.values(MaterialAccessState),
    enumName: 'material_access_state',
    default: MaterialAccessState.PendingPayment,
  })
  accessState!: MaterialAccessState;

  @Column({ type: 'varchar', length: 40, nullable: true })
  replacementState!: string | null;

  /**
   * Added or replaced by a cast member after they paid (cast link, GR-53):
   * Studio shows a New badge until the creator opens the card or downloads the
   * file (GR-20). Files uploaded before payment are not new.
   */
  @Column({ default: false })
  newForCreator!: boolean;

  /** Malware scan (GR-39): tries so far, and when the scan job may (re)try. Only used while pending_scan. */
  @Column({ type: 'int', default: 0, select: false })
  scanAttempts!: number;

  @Column({ type: 'timestamptz', nullable: true, select: false })
  scanNextAt!: Date | null;

  /** When the scanner gave its verdict; null when the file was never scanned (scanning off, or still queued). */
  @Column({ type: 'timestamptz', nullable: true })
  scannedAt!: Date | null;

  /** The scanner's signature name for an infected file (e.g. Eicar-Test-Signature). */
  @Column({ type: 'varchar', length: 120, nullable: true, select: false })
  scanSignature!: string | null;

  /** Tell the creator (C-E07) once the scan is clean: decided at confirm, sent only for clean files. */
  @Column({ default: false, select: false })
  notifyOnClean!: boolean;
}
