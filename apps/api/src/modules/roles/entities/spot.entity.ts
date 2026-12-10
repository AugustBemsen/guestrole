import { SpotState } from '@guestrole/shared';
import { Check, Column, Entity, Index, JoinColumn, ManyToOne, OneToOne, Unique } from 'typeorm';
import { CoreEntity } from '../../../common/core.entity';
import { Role } from './role.entity';
import type { Order } from '../../orders/entities/order.entity';

/**
 * One sellable seat of a role (spot_number 1..total_spots). Inventory lives
 * here so checkout can lock a single row instead of counting orders.
 */
@Entity('spots')
@Check(
  'CHK_spots_state',
  `("state" = 'available' AND "order_id" IS NULL) OR ("state" = 'reserved' AND "order_id" IS NOT NULL AND "reserved_until" IS NOT NULL) OR ("state" = 'sold' AND "order_id" IS NOT NULL)`,
)
@Unique('UQ_spots_role_spot_number', ['roleId', 'spotNumber'])
@Index('IDX_spots_role_state', ['roleId', 'state'])
export class Spot extends CoreEntity {
  @Column({ type: 'uuid' })
  roleId!: string;

  @ManyToOne(() => Role, (role) => role.spots, { onDelete: 'CASCADE' })
  @JoinColumn()
  role?: Role;

  @Column({ type: 'int' })
  spotNumber!: number;

  @Column({
    type: 'enum',
    enum: Object.values(SpotState),
    enumName: 'spot_state',
    default: SpotState.Available,
  })
  state!: SpotState;

  @Column({ type: 'timestamptz', nullable: true })
  reservedUntil!: Date | null;

  @Column({ type: 'uuid', nullable: true })
  orderId!: string | null;

  @OneToOne('Order', { onDelete: 'SET NULL', nullable: true })
  @JoinColumn()
  order?: Order | null;
}
