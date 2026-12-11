import { RateLimit } from '../common/rate-limit/rate-limit.entity';
import { AdminAuditLog } from '../modules/admin/entities/admin-audit-log.entity';
import { ActionToken } from '../modules/auth/entities/action-token.entity';
import { Creator } from '../modules/creators/creator.entity';
import { CreatorSlugHistory } from '../modules/creators/creator-slug-history.entity';
import { DomainEvent } from '../modules/events/entities/domain-event.entity';
import { EmailEvent } from '../modules/emails/entities/email-event.entity';
import { Gift } from '../modules/gifts/entities/gift.entity';
import { GiftClaimVerification } from '../modules/gifts/entities/gift-claim-verification.entity';
import { Material } from '../modules/materials/entities/material.entity';
import { MaterialExport } from '../modules/materials/entities/material-export.entity';
import { Payout } from '../modules/earnings/payout.entity';
import { ReplacementRequest } from '../modules/materials/entities/replacement-request.entity';
import { Consent } from '../modules/orders/entities/consent.entity';
import { Order } from '../modules/orders/entities/order.entity';
import { Participant } from '../modules/orders/entities/participant.entity';
import { Refund } from '../modules/payments/entities/refund.entity';
import { StripeEvent } from '../modules/payments/entities/stripe-event.entity';
import { JobHeartbeat } from '../modules/ops/job-heartbeat.entity';
import { Project } from '../modules/projects/entities/project.entity';
import { ReleaseEstimateChange } from '../modules/projects/entities/release-estimate-change.entity';
import { Role } from '../modules/roles/entities/role.entity';
import { Spot } from '../modules/roles/entities/spot.entity';
import { UpdateDelivery } from '../modules/updates/entities/update-delivery.entity';
import { ProjectUpdate } from '../modules/updates/entities/update.entity';
import { User } from '../modules/users/entities/user.entity';

/**
 * Every entity, registered once for the app and the CLI so relations always
 * resolve even when no module has called forFeature() for a table yet.
 */
export const ENTITIES = [
  RateLimit,
  User,
  Creator,
  CreatorSlugHistory,
  Project,
  ReleaseEstimateChange,
  Role,
  Spot,
  Order,
  Participant,
  Consent,
  Gift,
  GiftClaimVerification,
  Material,
  ReplacementRequest,
  MaterialExport,
  Payout,
  ProjectUpdate,
  UpdateDelivery,
  EmailEvent,
  DomainEvent,
  StripeEvent,
  Refund,
  ActionToken,
  AdminAuditLog,
  JobHeartbeat,
];
