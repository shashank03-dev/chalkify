// Files a person keeps (their board snapshot, recording chunks), in S3-compatible storage: Cloudflare R2 in
// production, the docker s3mock in dev and e2e. Every key starts with `u/<userId>/`, so one person's files can be
// listed and removed together and never mix with another's.
import { DeleteObjectsCommand, GetObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";

export interface FileStore {
  put(key: string, body: Uint8Array, type: string): Promise<void>;
  /** The file's bytes, or null when there is none. */
  get(key: string): Promise<Uint8Array | null>;
  remove(keys: string[]): Promise<void>;
  /** Every key under a prefix. */
  list(prefix: string): Promise<string[]>;
}

/** The slice of S3Client this uses, so tests can stand in for it. */
export interface S3Like { send(command: unknown): Promise<unknown> }

export interface StorageEnv {
  STORAGE_ENDPOINT?: string;
  STORAGE_BUCKET?: string;
  STORAGE_ACCESS_KEY_ID?: string;
  STORAGE_SECRET_ACCESS_KEY?: string;
}

/** Where a person's files start. Ids are Better Auth's (letters and digits), checked so a key can't escape it. */
export function userPrefix(userId: string): string {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(userId)) throw new Error("bad user id");
  return `u/${userId}/`;
}

export class S3Store implements FileStore {
  constructor(private readonly s3: S3Like, private readonly bucket: string) {}

  static fromEnv(env: StorageEnv): S3Store | null {
    const { STORAGE_ENDPOINT: endpoint, STORAGE_BUCKET: bucket, STORAGE_ACCESS_KEY_ID: accessKeyId, STORAGE_SECRET_ACCESS_KEY: secretAccessKey } = env;
    if (!endpoint || !bucket || !accessKeyId || !secretAccessKey) return null;
    // R2 takes region "auto"; path-style works on both R2 and s3mock.
    return new S3Store(new S3Client({ region: "auto", endpoint, forcePathStyle: true, credentials: { accessKeyId, secretAccessKey } }), bucket);
  }

  async put(key: string, body: Uint8Array, type: string) {
    await this.s3.send(new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: body, ContentType: type }));
  }

  async get(key: string): Promise<Uint8Array | null> {
    try {
      const r = (await this.s3.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }))) as { Body?: { transformToByteArray(): Promise<Uint8Array> } };
      return r.Body ? await r.Body.transformToByteArray() : null;
    } catch (e) {
      if ((e as { name?: string }).name === "NoSuchKey" || (e as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode === 404) return null;
      throw e;
    }
  }

  async remove(keys: string[]) {
    // S3 deletes at most 1000 keys a call.
    for (let i = 0; i < keys.length; i += 1000) {
      await this.s3.send(new DeleteObjectsCommand({ Bucket: this.bucket, Delete: { Objects: keys.slice(i, i + 1000).map((Key) => ({ Key })), Quiet: true } }));
    }
  }

  async list(prefix: string): Promise<string[]> {
    const keys: string[] = [];
    let token: string | undefined;
    do {
      const r = (await this.s3.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: token }))) as { Contents?: { Key?: string }[]; NextContinuationToken?: string };
      for (const o of r.Contents ?? []) if (o.Key) keys.push(o.Key);
      token = r.NextContinuationToken;
    } while (token);
    return keys;
  }
}

/** Removes every file a person owns. */
export async function removeUserFiles(store: FileStore, userId: string): Promise<void> {
  const keys = await store.list(userPrefix(userId));
  if (keys.length) await store.remove(keys);
}
