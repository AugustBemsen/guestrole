/** Query keys, one tree per resource so invalidating the root refreshes every view of it. */
export const HEALTH_QUERY_KEY = ['health'] as const;
export const HEALTH_VERSION_QUERY_KEY = ['health', 'version'] as const;
export const LEGAL_QUERY_KEY = ['legal'] as const;

export const CREATORS_QUERY_KEY = ['creators'] as const;
export const CREATORS_LIST_QUERY_KEY = ['creators', 'list'] as const;
export const CREATOR_QUERY_KEY = ['creators', 'detail'] as const;

export const AUTH_QUERY_KEY = ['auth'] as const;
export const ME_QUERY_KEY = ['auth', 'me'] as const;

export const STRIPE_CONNECT_QUERY_KEY = ['stripe', 'connect'] as const;

export const PARTICIPANT_DRAFT_QUERY_KEY = ['participants', 'me'] as const;

export const ORDER_STATUS_QUERY_KEY = ['orders', 'status'] as const;

export const ROLES_QUERY_KEY = ['roles'] as const;

export const CAST_QUERY_KEY = ['cast'] as const;

export const PROFILE_QUERY_KEY = ['profile'] as const;
export const SLUG_AVAILABILITY_QUERY_KEY = ['profile', 'slug-available'] as const;

export const PROJECTS_QUERY_KEY = ['projects'] as const;
export const PROJECTS_LIST_QUERY_KEY = ['projects', 'list'] as const;

/** C10 earnings (GR-26): summary and per-order pages. */
export const EARNINGS_QUERY_KEY = ['earnings'] as const;

export const ACCOUNT_DELETION_QUERY_KEY = ['account', 'deletion'] as const;

/** Public casting pages (GR-11); availability changes, so keep staleTime short. */
export const PUBLIC_CASTING_QUERY_KEY = ['public-casting'] as const;

export const HOME_QUERY_KEY = ['home'] as const;

/** F07 gift management (GR-29), by management token. */
export const GIFT_MANAGE_QUERY_KEY = ['gifts', 'manage'] as const;

/** F08 claim link (GR-30), by claim token. */
export const CLAIM_QUERY_KEY = ['claim'] as const;

/** Admin console (GR-32). */
export const ADMIN_QUERY_KEY = ['admin'] as const;
