import { ConflictException, UnprocessableEntityException } from '@nestjs/common';
import type { ProjectStatus } from '@guestrole/shared';

export type LifecycleAction = 'publish' | 'finishCasting' | 'release' | 'cancel' | 'deleteDraft';

/** A transition that the lifecycle does not allow from the current status (409). */
export class InvalidTransitionError extends ConflictException {
  constructor(
    readonly action: LifecycleAction,
    readonly from: ProjectStatus,
  ) {
    super({
      error: 'InvalidTransition',
      message: `Cannot ${action} a project that is ${from}`,
      action,
      from,
    });
  }
}

export type PublishBlocker =
  /** `field` is the API field name: type, title, description, artwork, closesAt, releaseEstimate, modelTraining. */
  | { code: 'missing_field'; field: string }
  | { code: 'invalid_field'; field: string }
  | { code: 'closes_at_in_past' }
  /** The release month is before this month. */
  | { code: 'release_estimate_in_past' }
  /** The release month is before the month casting closes. */
  | { code: 'release_before_close' }
  /** A role misses something a fan needs to see before paying. */
  | { code: 'role_incomplete'; roleId: string; fields: string[] }
  | { code: 'no_roles' }
  | { code: 'stripe_not_ready' }
  /** An admin restricted the account (GR-32). */
  | { code: 'creator_restricted' }
  /** Fan links are `/{slug}/...`, so a creator needs a public slug before going live. */
  | { code: 'creator_slug_missing' }
  | { code: 'other_active_project'; projectId: string };

/** Publish requirements not met; `reasons` lets the UI show each one (422). */
export class PublishBlockedError extends UnprocessableEntityException {
  constructor(readonly reasons: PublishBlocker[]) {
    super({ error: 'PublishBlocked', message: 'This project cannot be published yet', reasons });
  }
}
