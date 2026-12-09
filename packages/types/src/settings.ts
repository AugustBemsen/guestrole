/** C11 Settings (GR-26). Profile edits use the GR-7 profile endpoints; Stripe uses GR-8 connect. */

/** `POST /auth/email`: 422 `wrong_password` or `same_email`, 409 `email_taken`. The new address gets a link. */
export interface ChangeEmailInput {
  newEmail: string;
  password: string;
}

/** `POST /auth/email/confirm` with the token from the link: 410 `link_expired` when used or expired. */
export interface ConfirmEmailChangeResult {
  email: string;
}

/** `POST /auth/password`: 422 `wrong_password`. Ends other sessions; this one gets new cookies. */
export interface ChangePasswordInput {
  currentPassword: string;
  newPassword: string;
}

export type DeletionBlocker = 'active_project' | 'refunds_in_progress' | 'open_disputes';

/**
 * `GET /creators/me/account/deletion`, and `POST` to ask support to delete the account
 * (409 `deletion_blocked` with `blockers`). Idempotent: a second request keeps the first date.
 */
export interface AccountDeletionStatus {
  blockers: DeletionBlocker[];
  requestedAt: string | null;
}
