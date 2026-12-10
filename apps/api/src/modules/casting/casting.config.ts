export const CASTING_CONFIG = Symbol('CASTING_CONFIG');

export interface CastingConfig {
  /** Gift this role on F03. Off until Mystery Gifting (GR-29) lands. */
  giftsEnabled: boolean;
}

export function castingConfigFromEnv(env: NodeJS.ProcessEnv = process.env): CastingConfig {
  return { giftsEnabled: env.GIFTS_ENABLED === 'true' };
}
