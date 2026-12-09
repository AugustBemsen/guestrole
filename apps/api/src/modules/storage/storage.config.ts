/** S3-compatible storage (Cloudflare R2, AWS S3, or MinIO locally). */
export interface StorageConfig {
  endpoint?: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
  /** Avatars and artwork. Public read, served through PUBLIC_ASSETS_URL (CDN). */
  publicBucket: string;
  /** Fan photos, voice and update media. No public access, no listing. */
  privateBucket: string;
  publicAssetsUrl: string;
}

export function storageConfigFromEnv(env: NodeJS.ProcessEnv = process.env): StorageConfig {
  const endpoint = env.S3_ENDPOINT || undefined;
  const publicBucket = env.S3_PUBLIC_BUCKET ?? 'public-assets';
  return {
    endpoint,
    region: env.S3_REGION ?? 'auto',
    accessKeyId: env.S3_ACCESS_KEY_ID ?? '',
    secretAccessKey: env.S3_SECRET_ACCESS_KEY ?? '',
    forcePathStyle: env.S3_FORCE_PATH_STYLE === 'true',
    publicBucket,
    privateBucket: env.S3_PRIVATE_BUCKET ?? 'private-media',
    publicAssetsUrl: (env.PUBLIC_ASSETS_URL ?? `${endpoint ?? ''}/${publicBucket}`).replace(
      /\/$/,
      '',
    ),
  };
}

export const STORAGE_CONFIG = Symbol('STORAGE_CONFIG');
