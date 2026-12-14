import { randomUUID } from 'node:crypto';
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutBucketPolicyCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Upload } from '@aws-sdk/lib-storage';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Readable } from 'node:stream';
import { Inject, Injectable } from '@nestjs/common';
import { STORAGE_CONFIG, type StorageConfig } from './storage.config';

export type Bucket = 'public' | 'private';

export interface SignedUpload {
  url: string;
  /** Headers the client must send with the PUT; they are part of the signature. */
  headers: Record<string, string>;
  expiresAt: Date;
}

/**
 * Thin wrapper over the S3 API. Object keys are random UUID paths with no
 * names, emails or role names in them. Never log a key or a signed URL.
 */
@Injectable()
export class StorageService {
  readonly client: S3Client;

  constructor(@Inject(STORAGE_CONFIG) private readonly config: StorageConfig) {
    this.client = new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      forcePathStyle: config.forcePathStyle,
      credentials: { accessKeyId: config.accessKeyId, secretAccessKey: config.secretAccessKey },
      // R2 and MinIO don't support the default CRC32 checksums on presigned PUTs.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
  }

  bucketName(bucket: Bucket): string {
    return bucket === 'public' ? this.config.publicBucket : this.config.privateBucket;
  }

  /** `pm/{uuid}/{uuid}` for private media, `pa/{uuid}/{uuid}` for public assets. */
  newKey(bucket: Bucket): string {
    return `${bucket === 'private' ? 'pm' : 'pa'}/${randomUUID()}/${randomUUID()}`;
  }

  /** Presigned PUT with content type and exact length signed in. */
  async signUpload(
    bucket: Bucket,
    key: string,
    mime: string,
    sizeBytes: number,
    ttlSeconds: number,
  ): Promise<SignedUpload> {
    const command = new PutObjectCommand({
      Bucket: this.bucketName(bucket),
      Key: key,
      ContentType: mime,
      ContentLength: sizeBytes,
    });
    const url = await getSignedUrl(this.client, command, {
      expiresIn: ttlSeconds,
      signableHeaders: new Set(['content-type', 'content-length']),
    });
    return {
      url,
      headers: { 'Content-Type': mime, 'Content-Length': String(sizeBytes) },
      expiresAt: new Date(Date.now() + ttlSeconds * 1000),
    };
  }

  /** Presigned GET that downloads as an attachment. */
  signDownload(bucket: Bucket, key: string, ttlSeconds: number, filename: string): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: this.bucketName(bucket),
      Key: key,
      ResponseContentDisposition: `attachment; filename="${filename.replace(/[^\w.-]/g, '_')}"`,
    });
    return getSignedUrl(this.client, command, { expiresIn: ttlSeconds });
  }

  /** Presigned GET shown inline (thumbnails in Studio). `contentType` pins the served type (GR-38 voice playback), whatever the object was stored with. */
  signView(bucket: Bucket, key: string, ttlSeconds: number, contentType?: string): Promise<string> {
    const command = new GetObjectCommand({
      Bucket: this.bucketName(bucket),
      Key: key,
      ...(contentType
        ? { ResponseContentType: contentType, ResponseContentDisposition: 'inline' }
        : {}),
    });
    return getSignedUrl(this.client, command, { expiresIn: ttlSeconds });
  }

  /** Streams an object; the caller must consume or destroy the stream. */
  async stream(bucket: Bucket, key: string): Promise<Readable> {
    const res = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucketName(bucket), Key: key }),
    );
    return res.Body as Readable;
  }

  /** Uploads a stream of unknown length (multipart, a few parts in memory at a time). Returns its size. */
  async putStream(
    bucket: Bucket,
    key: string,
    body: Readable,
    contentType: string,
  ): Promise<number> {
    let size = 0;
    body.on('data', (chunk: Buffer) => {
      size += chunk.length;
    });
    await new Upload({
      client: this.client,
      params: { Bucket: this.bucketName(bucket), Key: key, Body: body, ContentType: contentType },
      partSize: 8 * 1024 * 1024,
      queueSize: 2,
    }).done();
    return size;
  }

  publicUrl(key: string): string {
    return `${this.config.publicAssetsUrl}/${key}`;
  }

  /** Size and type of an uploaded object, or null when it does not exist. */
  async head(
    bucket: Bucket,
    key: string,
  ): Promise<{ sizeBytes: number; contentType?: string } | null> {
    try {
      const res = await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucketName(bucket), Key: key }),
      );
      return { sizeBytes: res.ContentLength ?? 0, contentType: res.ContentType };
    } catch (err) {
      if ((err as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) {
        return null;
      }
      throw err;
    }
  }

  /** Reads an object (or its first `bytes`) into memory. */
  async read(bucket: Bucket, key: string, bytes?: number): Promise<Buffer> {
    const res = await this.client.send(
      new GetObjectCommand({
        Bucket: this.bucketName(bucket),
        Key: key,
        Range: bytes ? `bytes=0-${bytes - 1}` : undefined,
      }),
    );
    return Buffer.from(await res.Body!.transformToByteArray());
  }

  async put(bucket: Bucket, key: string, body: Buffer, contentType: string): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucketName(bucket),
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
  }

  async delete(bucket: Bucket, key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucketName(bucket), Key: key }));
  }

  /**
   * Creates both buckets if missing (local MinIO and tests). The public bucket
   * gets an anonymous-read policy; the private bucket gets none, so S3 denies
   * every unsigned request. In production the buckets are created in the
   * provider console (see docs/storage.md).
   */
  async ensureBuckets(): Promise<void> {
    for (const bucket of ['public', 'private'] as const) {
      const Bucket = this.bucketName(bucket);
      try {
        await this.client.send(new HeadBucketCommand({ Bucket }));
      } catch {
        await this.client.send(new CreateBucketCommand({ Bucket }));
      }
    }
    await this.client.send(
      new PutBucketPolicyCommand({
        Bucket: this.config.publicBucket,
        Policy: JSON.stringify({
          Version: '2012-10-17',
          Statement: [
            {
              Effect: 'Allow',
              Principal: '*',
              Action: ['s3:GetObject'],
              Resource: [`arn:aws:s3:::${this.config.publicBucket}/*`],
            },
          ],
        }),
      }),
    );
  }
}
