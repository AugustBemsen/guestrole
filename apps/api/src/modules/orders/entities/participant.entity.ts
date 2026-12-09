import { MaterialsStatus } from '@guestrole/shared';
import { Column, Entity, Index, JoinColumn, ManyToOne, OneToOne } from 'typeorm';
import { CoreEntity } from '../../../common/core.entity';
import { Role } from '../../roles/entities/role.entity';
import { Order } from './order.entity';

/**
 * The person who appears in the video: the buyer for a personal order, the
 * recipient for a gift. A participant draft exists before checkout (materials
 * are uploaded first), so order_id is set when the order is created.
 */
@Entity('participants')
export class Participant extends CoreEntity {
  @Index()
  @Column({ type: 'uuid' })
  roleId!: string;

  @ManyToOne(() => Role, { onDelete: 'RESTRICT' })
  @JoinColumn()
  role?: Role;

  @Column({ type: 'uuid', nullable: true })
  orderId!: string | null;

  @OneToOne(() => Order, { onDelete: 'SET NULL' })
  @JoinColumn()
  order?: Order | null;

  @Column({ type: 'varchar', length: 120, nullable: true, select: false })
  name!: string | null;

  @Column({ type: 'varchar', length: 320, nullable: true, select: false })
  email!: string | null;

  @Column({ type: 'timestamptz', nullable: true })
  emailVerifiedAt!: Date | null;

  @Column({
    type: 'enum',
    enum: Object.values(MaterialsStatus),
    enumName: 'materials_status',
    default: MaterialsStatus.Incomplete,
  })
  materialsStatus!: MaterialsStatus;

  @Column({ type: 'uuid', nullable: true })
  consentId!: string | null;
}
