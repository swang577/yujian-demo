export interface PutObjectInput {
  key: string;
  body: Buffer;
  contentType: string;
}

export interface PresignPutInput {
  key: string;
  contentType: string;
  byteSize: number;
  expiresInSeconds: number;
}

export interface PresignGetInput {
  key: string;
  expiresInSeconds: number;
}

export interface HeadObjectResult {
  contentType?: string;
  byteSize?: number;
  etag?: string;
}

export interface StoredObject {
  body: Buffer;
  contentType?: string;
}

export interface ObjectStorage {
  putObject(input: PutObjectInput): Promise<void>;
  getObjectUrl(key: string): Promise<string>;
  presignPut(input: PresignPutInput): Promise<{ url: string; headers: Record<string, string> }>;
  presignGet(input: PresignGetInput): Promise<string>;
  headObject(key: string): Promise<HeadObjectResult | null>;
  getObject(key: string): Promise<StoredObject>;
  deleteObject(key: string): Promise<void>;
}
