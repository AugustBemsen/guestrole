/**
 * Product defaults. Where a ticket names an open question (Q1 to Q19 or a P0
 * item), the stated default lives here so it can change in one place.
 */

/** Minimum role price, in cents (USD). */
export const MIN_ROLE_PRICE_CENTS = 500;

/** Maximum role price, in cents (USD 10,000), GR-9. */
export const MAX_ROLE_PRICE_CENTS = 1_000_000;

/** Spots per role, GR-9: 1 to 500. Adding spots later (GR-19) can't pass the maximum either. */
export const MAX_ROLE_SPOTS = 500;

/** Creator-defined extra material slots per role (labels, required or optional), GR-9. */
export const MAX_ROLE_EXTRA_SLOTS = 10;

/** Project types on C08 (GR-9). Stored as these keys; labels are UI copy. */
export const PROJECT_TYPES = ['film', 'series_episode', 'music_video', 'sketch', 'other'] as const;
export type ProjectType = (typeof PROJECT_TYPES)[number];

export const PROJECT_TITLE_MAX_LENGTH = 80;
export const PROJECT_DESCRIPTION_MAX_LENGTH = 2000;

/**
 * Project fields a creator can still change after publishing (GR-9, default for Q4). `closesAt` can only move
 * later. Everything else (type, title, disclosures, preview) is locked once casting is open.
 */
export const PROJECT_FIELDS_EDITABLE_WHEN_LIVE = [
  'description',
  'artwork',
  'releaseEstimate',
  'closesAt',
] as const;

/** In production only the release estimate can move (GR-27): the cast gets P07 when it does. */
export const PROJECT_FIELDS_EDITABLE_IN_PRODUCTION = ['releaseEstimate'] as const;

/** Optional reason for a release estimate change, quoted in P07. */
export const ESTIMATE_REASON_MAX_LENGTH = 500;

/** Public images (avatars, project and role artwork): verified by magic bytes after upload. */
export const PUBLIC_IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const AVATAR_MAX_BYTES = 5 * 1024 * 1024;
export const ARTWORK_MAX_BYTES = 10 * 1024 * 1024;

/**
 * Beta features (off for launch). The API refuses their fields while off, so a client can't store data that no
 * screen shows: preview video URL on projects, voice requirements on roles.
 */
export const FEATURES = {
  previewVideo: false,
  voiceRequirements: false,
} as const;

/**
 * What a fan gets back when the creator cancels (GR-24, default for Q9 until the P0 decision): `full` refunds the
 * whole amount paid and the platform absorbs the Stripe fee; `net_of_stripe_fee` keeps the fee when it is known.
 */
export const CANCELLATION_REFUND: 'full' | 'net_of_stripe_fee' = 'full';

/** Refund job retries (GR-24): exponential backoff from 1 minute, capped at 1 hour, then the refund fails. */
export const REFUND_MAX_ATTEMPTS = 8;

/** Platform commission as a fraction of gross. Computed server side only. */
export const COMMISSION_RATE = 0.1;

/** Default currency for prices and orders (ISO 4217, lowercase as Stripe uses it). */
export const DEFAULT_CURRENCY = 'usd';

/**
 * Required before a draft can be published (GR-5). Roles also need a price of
 * at least MIN_ROLE_PRICE_CENTS and at least one spot.
 */
export const PUBLISH_REQUIRED_PROJECT_FIELDS = [
  'type',
  'title',
  'description',
  'closesAt',
  'releaseEstimateCurrent',
] as const;

/** Upload rules for personal media (GR-12). Types are verified by magic bytes after upload. */
export const MEDIA_RULES = {
  photo: {
    mimes: ['image/jpeg', 'image/png', 'image/webp', 'image/heic'],
    maxBytes: 15 * 1024 * 1024,
  },
  voice: {
    // mp3, m4a and wav uploads, plus what browsers record with MediaRecorder (webm and ogg Opus, Safari mp4).
    mimes: [
      'audio/mpeg',
      'audio/mp4',
      'audio/x-m4a',
      'audio/wav',
      'audio/x-wav',
      'audio/vnd.wave',
      'audio/webm',
      'audio/ogg',
    ],
    maxBytes: 25 * 1024 * 1024,
  },
} as const;
export type MediaKind = keyof typeof MEDIA_RULES;

/** Signed URL lifetimes, in seconds. */
export const UPLOAD_URL_TTL_SECONDS = 10 * 60;
export const DOWNLOAD_URL_TTL_SECONDS = 5 * 60;
/** Replacement requests (GR-21, Q15 defaults): open for 7 days, P02 reminder after 3, reason up to 500 characters. */
export const REPLACEMENT_TTL_DAYS = 7;
export const REPLACEMENT_REMINDER_DAYS = 3;
export const REPLACEMENT_REASON_MAX_LENGTH = 500;

/** Materials ZIP exports (GR-20): the download link lasts 15 minutes, the file 24 hours. */
export const EXPORT_URL_TTL_SECONDS = 15 * 60;
export const EXPORT_RETENTION_SECONDS = 24 * 3600;

/**
 * Q13 default (GR-34): uploads nobody paid for are deleted after this many days without activity, and upload
 * slots never confirmed are removed after the same time. Creators never see either.
 */
export const ABANDONED_UPLOAD_RETENTION_DAYS = 7;

/**
 * Cast updates (GR-22): a message up to 2000 characters, plus an optional image (10 MB) or clip (mp4, 100 MB)
 * in private media. Fans view media through a per-recipient `/u/{token}` link valid 30 days.
 */
export const UPDATE_BODY_MAX_LENGTH = 2000;
export const UPDATE_MEDIA_RULES = {
  image: { mimes: ['image/jpeg', 'image/png', 'image/webp'], maxBytes: 10 * 1024 * 1024 },
  clip: { mimes: ['video/mp4'], maxBytes: 100 * 1024 * 1024 },
} as const;
export type UpdateMediaKind = keyof typeof UPDATE_MEDIA_RULES;
export const UPDATE_MEDIA_LINK_TTL_DAYS = 30;
/** Emails sent per run of the update delivery job; a failed delivery is retried this many times. */
export const UPDATE_DELIVERY_BATCH_SIZE = 50;
export const UPDATE_DELIVERY_MAX_ATTEMPTS = 5;

/**
 * Release (GR-25, CM04). Any https URL is accepted; Studio warns when the host is not one of these (or a
 * subdomain). Message to the cast up to 1000 characters.
 */
export const RELEASE_URL_HOSTS = [
  'youtube.com',
  'youtu.be',
  'vimeo.com',
  'tiktok.com',
  'instagram.com',
  'x.com',
] as const;
export const RELEASE_URL_MAX_LENGTH = 2048;
export const RELEASE_MESSAGE_MAX_LENGTH = 1000;
/** Days after release before an order's creator earnings become eligible for payout (pending P0). */
export const REVIEW_WINDOW_DAYS = 7;

/** C11 change of login email (GR-26): the confirmation link to the new address lasts 24 hours. */
export const CHANGE_EMAIL_TTL_SECONDS = 24 * 3600;

/** Longest side of the private image preview, in pixels. */
export const MEDIA_PREVIEW_MAX_PX = 800;

/** Versions of the Terms (W05) and Creator Guidelines (W08) a creator accepts at sign-up. */
export const TERMS_VERSION = '2026-12';
export const GUIDELINES_VERSION = '2026-12';
/** Version of the Privacy policy (W06). Shown, not accepted. */
export const PRIVACY_VERSION = '2026-12';

/** Creator auth (GR-6). */
export const PASSWORD_MIN_LENGTH = 10;
export const VERIFY_EMAIL_TTL_SECONDS = 24 * 3600;
export const RESET_PASSWORD_TTL_SECONDS = 3600;
export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 3600;
/** A just-rotated refresh token still works this long (two tabs refreshing at once); then reuse means theft. */
export const REFRESH_REUSE_GRACE_SECONDS = 30;
export const VERIFY_RESEND_MAX_PER_HOUR = 3;

/** Fan participant drafts (GR-13): the draft link and cookie last 2 hours. */
export const PARTICIPANT_DRAFT_TTL_SECONDS = 2 * 3600;

/** Versions of the fan consent text and of the Refunds policy (W07) the fan accepts. */
export const CONSENT_VERSION = '2026-12';
export const REFUND_POLICY_VERSION = '2026-12';

/**
 * GR-33: false until specialist legal review signs off the final wording (before live money). While false,
 * every legal page shows a "Draft, under legal review" banner.
 */
export const LEGAL_FINAL = false;

/** The four policy pages (W05 to W08). Text lives in `content/legal/<slug>.mdx`; its front matter must match. */
export const LEGAL_DOCUMENTS = [
  {
    slug: 'terms',
    screen: 'W05',
    title: 'Terms of Service',
    version: TERMS_VERSION,
    effectiveDate: '2026-12-28',
  },
  {
    slug: 'privacy',
    screen: 'W06',
    title: 'Privacy Policy',
    version: PRIVACY_VERSION,
    effectiveDate: '2026-12-28',
  },
  {
    slug: 'refunds',
    screen: 'W07',
    title: 'Refunds and Cancellation',
    version: REFUND_POLICY_VERSION,
    effectiveDate: '2026-12-28',
  },
  {
    slug: 'guidelines',
    screen: 'W08',
    title: 'Creator and Content Guidelines',
    version: GUIDELINES_VERSION,
    effectiveDate: '2026-12-28',
  },
] as const;
export type LegalDocumentSlug = (typeof LEGAL_DOCUMENTS)[number]['slug'];

/** A material slot a participant fills. */
export interface MaterialSlot {
  slot: string;
  label: string;
  kind: MediaKind;
  required: boolean;
  /** Voice slots (GR-38): what to say, shown on F04. Null when the creator gave none. */
  prompt?: string | null;
  /** Voice slots (GR-38): longest recording accepted, in seconds. */
  maxSeconds?: number;
}

/** Voice recordings (GR-38): the creator picks a limit per slot, 60 seconds unless they say otherwise. */
export const VOICE_DEFAULT_MAX_SECONDS = 60;
export const VOICE_MAX_SECONDS_LIMIT = 300;
/** Shorter than this is treated as an empty or accidental recording. */
export const VOICE_MIN_SECONDS = 1;
export const VOICE_PROMPT_MAX_LENGTH = 300;

/**
 * Standard photo slots on F04. Only the selfie is required (team decision, 9 Dec); the
 * other angles are optional and help the creator. Labels are placeholders until Figma copy.
 */
export const STANDARD_PHOTO_SLOTS: readonly MaterialSlot[] = [
  { slot: 'photo_selfie', label: 'Selfie, face straight on', kind: 'photo', required: true },
  { slot: 'photo_left', label: 'Face, left profile', kind: 'photo', required: false },
  { slot: 'photo_right', label: 'Face, right profile', kind: 'photo', required: false },
  {
    slot: 'photo_three_quarter',
    label: 'Face, three-quarter angle',
    kind: 'photo',
    required: false,
  },
  { slot: 'photo_full_body', label: 'Full body, standing', kind: 'photo', required: false },
];

/** Checkout (GR-14). Commission in basis points so the math stays in integers: round(gross * 1000 / 10000). */
export const COMMISSION_BPS = 1000;
/** How long the fan has to pay on Stripe Checkout (P1 default: 30 minutes, the Stripe minimum). */
export const RESERVATION_TTL_MINUTES = 30;
/** Added to the Stripe expiry so session creation a moment after the reservation still meets Stripe's 30 minute minimum. */
export const CHECKOUT_CREATE_GRACE_SECONDS = 60;
/** The spot stays held this long after the Stripe session expires, so a payment completed at the last second is not oversold. */
export const RESERVATION_WEBHOOK_GRACE_SECONDS = 5 * 60;
/** Order status link (F06) in the Stripe success URL and the confirmation email. */
export const ORDER_VIEW_TTL_SECONDS = 180 * 24 * 3600;

/**
 * Fan casting page link (/cast/{token}, GR-53). The token row expires after a
 * long ceiling; the link stops working CAST_LINK_GRACE_DAYS after the project
 * is released or cancelled, whichever comes first.
 */
export const CAST_LINK_TTL_SECONDS = 400 * 24 * 3600;
export const CAST_LINK_GRACE_DAYS = 30;
/** Creator notice (C-E07) when a cast member changes materials: at most once per cast member per window. */
export const MATERIALS_NOTICE_WINDOW_SECONDS = 3600;

/**
 * Email Reference templates that wait on policy decisions (GR-18): built, but EmailService records them as
 * `suppressed` instead of sending unless EMAIL_POLICY_GATED_ENABLED=true (GR-27).
 */
export const POLICY_GATED_EMAILS = ['G03', 'G05', 'X01', 'X02', 'X03', 'X04', 'P08'] as const;

/** C-E08 "casting closes soon" goes out this long before `closes_at` (GR-27). */
export const CASTING_CLOSING_NOTICE_HOURS = 24;

/** C-E09: a production reminder after this many days in production without a Cast Update (default). */
export const PRODUCTION_REMINDER_DAYS = 30;

/** Mystery gifts (GR-29): the claim link works this long after payment (default, P0 gift decision). */
export const GIFT_CLAIM_TTL_DAYS = 30;
/** Optional note from the buyer to the recipient. */
export const GIFT_MESSAGE_MAX_LENGTH = 300;
/** At most one G01 resend per gift per hour from the management page. */
export const GIFT_RESEND_WINDOW_SECONDS = 3600;

/** Gift claim (GR-30): the emailed 6-digit code and link work this long. */
export const GIFT_CLAIM_CODE_TTL_SECONDS = 15 * 60;
/** Wrong codes allowed per emailed code; then the recipient asks for a new one. */
export const GIFT_CLAIM_CODE_MAX_ATTEMPTS = 5;
/** Verification emails per gift per hour (caps code guessing at 5 × 5 tries an hour). */
export const GIFT_CLAIM_CODES_PER_HOUR = 5;
/** Longest recipient disclosure a creator can write on a role (Q19 default: short and consent safe). */
export const RECIPIENT_DISCLOSURE_MAX_LENGTH = 500;

/** Admin sessions (GR-32) end after this long: the admin signs in again (no refresh). */
export const ADMIN_SESSION_TTL_SECONDS = 12 * 3600;
/** Every admin action needs a reason this long at least. */
export const ADMIN_REASON_MIN_LENGTH = 5;
