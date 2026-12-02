import type { BlobMeta, BlobStore, Caller } from "@mailworker/core";

/** R2 refuses a delete of more than a thousand keys in one call. */
const MAX_DELETE_KEYS = 1000;

export class R2Blobs implements BlobStore {
  constructor(private readonly bucket: R2Bucket) {}

  async put(ctx: Caller, key: string, body: Uint8Array, meta?: BlobMeta): Promise<void> {
    assertOwned(ctx, key);
    await this.bucket.put(key, body, {
      httpMetadata: {
        ...(meta?.contentType === undefined ? {} : { contentType: meta.contentType }),
        ...(meta?.filename === undefined
          ? {}
          : { contentDisposition: contentDisposition(meta.filename) }),
      },
    });
  }

  async get(ctx: Caller, key: string): Promise<Uint8Array | null> {
    assertOwned(ctx, key);
    const object = await this.bucket.get(key);
    if (object === null) return null;
    return new Uint8Array(await object.arrayBuffer());
  }

  async delete(ctx: Caller, keys: readonly string[]): Promise<void> {
    const owned = keys.filter((key) => isOwned(ctx, key));
    for (let i = 0; i < owned.length; i += MAX_DELETE_KEYS) {
      await this.bucket.delete(owned.slice(i, i + MAX_DELETE_KEYS));
    }
  }
}

function isOwned(ctx: Caller, key: string): boolean {
  return key.split("/")[1] === ctx.accountId;
}

function assertOwned(ctx: Caller, key: string): void {
  if (!isOwned(ctx, key)) {
    throw new Error(`Blob key ${key} does not belong to account ${ctx.accountId}.`);
  }
}

function contentDisposition(filename: string): string {
  const ascii = filename.replace(/[^\w.\- ]/g, "_");
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(filename)}`;
}
