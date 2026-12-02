import type { Caller, EmailAddress } from "@core/domain";
import type { SuppressionEntry } from "@core/domain/delivery/suppression";

export interface BlobStore {
  put(ctx: Caller, key: string, body: Uint8Array, meta?: BlobMeta): Promise<void>;
  get(ctx: Caller, key: string): Promise<Uint8Array | null>;
  delete(ctx: Caller, keys: readonly string[]): Promise<void>;
}

export interface BlobMeta {
  readonly contentType?: string;
  readonly filename?: string;
}

export interface SuppressionList {
  /** Which of these addresses are suppressed. Batched: SendPolicy needs all of them. */
  filterSuppressed(ctx: Caller, addresses: readonly EmailAddress[]): Promise<EmailAddress[]>;
  add(ctx: Caller, entry: SuppressionEntry): Promise<void>;
  remove(ctx: Caller, address: EmailAddress): Promise<void>;
  list(ctx: Caller): Promise<SuppressionEntry[]>;
}
