import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutBucketEncryptionCommand,
  PutBucketPolicyCommand,
  PutObjectCommand,
  PutPublicAccessBlockCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import type { Env } from '../../core/config/env';
import type { HeadObjectResult, ObjectStorage, PresignGetInput, PresignPutInput, PutObjectInput, StoredObject } from '../../ports/object-storage';

export function usesPathStyle(env: Pick<Env, 'STORAGE_PROVIDER' | 'S3_FORCE_PATH_STYLE'>): boolean {
  return env.STORAGE_PROVIDER === 'oss' ? false : env.S3_FORCE_PATH_STYLE;
}

export function storageClient(env: Env): S3Client {
  return new S3Client({
    region: env.S3_REGION,
    endpoint: env.S3_ENDPOINT || undefined,
    forcePathStyle: usesPathStyle(env),
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    credentials: {
      accessKeyId: env.S3_ACCESS_KEY_ID,
      secretAccessKey: env.S3_SECRET_ACCESS_KEY,
    },
  });
}

export async function signPutObject(client: S3Client, bucket: string, input: PresignPutInput): Promise<{ url: string; headers: Record<string, string> }> {
  const url = await getSignedUrl(
    client,
    new PutObjectCommand({
      Bucket: bucket,
      Key: input.key,
      ContentType: input.contentType,
      ContentLength: input.byteSize,
    }),
    { expiresIn: input.expiresInSeconds, signableHeaders: new Set(['content-type']) },
  );
  return { url, headers: { 'Content-Type': input.contentType } };
}

function isMissing(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const name = 'name' in error ? String(error.name) : '';
  const status = '$metadata' in error ? (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode : undefined;
  return name === 'NotFound' || name === 'NoSuchKey' || name === 'NoSuchBucket' || name === 'NotFoundError' || status === 404;
}

function isAlreadyExists(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('name' in error)) return false;
  const name = String(error.name);
  return name === 'BucketAlreadyOwnedByYou' || name === 'BucketAlreadyExists';
}

export class S3ObjectStorage implements ObjectStorage {
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly region: string;
  private readonly endpoint: string;
  private readonly forcePathStyle: boolean;
  private preparing: Promise<void> | undefined;

  constructor(env: Env) {
    this.bucket = env.S3_BUCKET;
    this.region = env.S3_REGION;
    this.endpoint = env.S3_ENDPOINT;
    this.forcePathStyle = usesPathStyle(env);
    this.client = storageClient(env);
  }

  async putObject(input: PutObjectInput): Promise<void> {
    await this.prepare();
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: input.key,
        Body: input.body,
        ContentType: input.contentType,
      }),
    );
  }

  async getObjectUrl(key: string): Promise<string> {
    if (this.endpoint && this.forcePathStyle) {
      return `${this.endpoint.replace(/\/$/, '')}/${this.bucket}/${key}`;
    }
    if (this.endpoint) {
      const url = new URL(this.endpoint);
      return `${url.protocol}//${this.bucket}.${url.host}/${key}`;
    }
    return `https://${this.bucket}.s3.${this.region}.amazonaws.com/${key}`;
  }

  async presignPut(input: PresignPutInput): Promise<{ url: string; headers: Record<string, string> }> {
    await this.prepare();
    return signPutObject(this.client, this.bucket, input);
  }

  async presignGet(input: PresignGetInput): Promise<string> {
    await this.prepare();
    return getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.bucket, Key: input.key }), {
      expiresIn: input.expiresInSeconds,
    });
  }

  async headObject(key: string): Promise<HeadObjectResult | null> {
    await this.prepare();
    try {
      const output = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return { contentType: output.ContentType, byteSize: output.ContentLength, etag: output.ETag };
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }

  async getObject(key: string): Promise<StoredObject> {
    await this.prepare();
    const output = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    const payload = output.Body;
    if (!payload || !('transformToByteArray' in payload)) throw new Error('Object body missing');
    return { body: Buffer.from(await payload.transformToByteArray()), contentType: output.ContentType };
  }

  async deleteObject(key: string): Promise<void> {
    await this.prepare();
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  private prepare(): Promise<void> {
    if (!this.preparing) {
      this.preparing = this.prepareOnce().catch((error: unknown) => {
        this.preparing = undefined;
        throw error;
      });
    }
    return this.preparing;
  }

  private async prepareOnce(): Promise<void> {
    let last: unknown;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      try {
        await this.ensureBucket();
        await this.applyGuards();
        return;
      } catch (error) {
        last = error;
        await new Promise((resolve) => setTimeout(resolve, 200 * (attempt + 1)));
      }
    }
    throw last;
  }

  private async ensureBucket(): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
    } catch (error) {
      if (!isMissing(error) && !isAlreadyExists(error)) {
        try {
          await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
          return;
        } catch (createError) {
          if (isAlreadyExists(createError)) return;
          throw createError;
        }
      }
      if (isMissing(error)) {
        try {
          await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }));
        } catch (createError) {
          if (!isAlreadyExists(createError)) throw createError;
        }
      }
    }
  }

  private async applyGuards(): Promise<void> {
    const objects = `arn:aws:s3:::${this.bucket}/*`;
    const restricted = `arn:aws:s3:::${this.bucket}/restricted/*`;
    const enforce = this.endpoint.length === 0;
    await this.guard(enforce, () =>
      this.client.send(
        new PutPublicAccessBlockCommand({
          Bucket: this.bucket,
          PublicAccessBlockConfiguration: {
            BlockPublicAcls: true,
            IgnorePublicAcls: true,
            BlockPublicPolicy: true,
            RestrictPublicBuckets: true,
          },
        }),
      ),
    );
    await this.bestEffort(() =>
      this.client.send(
        new PutBucketEncryptionCommand({
          Bucket: this.bucket,
          ServerSideEncryptionConfiguration: {
            Rules: [{ ApplyServerSideEncryptionByDefault: { SSEAlgorithm: 'AES256' } }],
          },
        }),
      ),
    );
    await this.guard(enforce, () =>
      this.client.send(
        new PutBucketPolicyCommand({
          Bucket: this.bucket,
          Policy: JSON.stringify({
            Version: '2012-10-17',
            Statement: [
              {
                Sid: 'DenyAnonymousGet',
                Effect: 'Deny',
                Principal: '*',
                Action: 's3:GetObject',
                Resource: [this.bucketArn(), objects],
                Condition: { StringEquals: { 'aws:PrincipalType': 'Anonymous' } },
              },
              {
                Sid: 'DenyPublicAclOnRestricted',
                Effect: 'Deny',
                Principal: '*',
                Action: ['s3:PutObject', 's3:PutObjectAcl'],
                Resource: restricted,
                Condition: { StringEquals: { 's3:x-amz-acl': 'public-read' } },
              },
            ],
          }),
        }),
      ),
    );
  }

  private bucketArn(): string {
    return `arn:aws:s3:::${this.bucket}`;
  }

  private async guard(enforce: boolean, send: () => Promise<unknown>): Promise<void> {
    if (enforce) {
      await send();
      return;
    }
    await this.bestEffort(send);
  }

  private async bestEffort(send: () => Promise<unknown>): Promise<void> {
    try {
      await send();
    } catch {
      return;
    }
  }
}
