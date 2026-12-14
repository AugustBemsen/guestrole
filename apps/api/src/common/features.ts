import { FEATURES } from '@guestrole/shared';

export type FeatureName = keyof typeof FEATURES;

const ENV: Record<FeatureName, string> = {
  previewVideo: 'FEATURE_PREVIEW_VIDEO',
  voiceRequirements: 'FEATURE_VOICE_REQUIREMENTS',
};

/**
 * Whether a beta feature is on. `FEATURES` in @guestrole/shared is the default the web build also reads; the API
 * can be switched per environment with `FEATURE_*=true|false` (beta servers, e2e tests). Anything else means the
 * default. Read on every call, so a test can flip it.
 */
export function featureOn(name: FeatureName): boolean {
  const value = process.env[ENV[name]];
  if (value === 'true') return true;
  if (value === 'false') return false;
  return FEATURES[name];
}
