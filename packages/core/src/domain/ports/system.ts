import type { RfcMessageId, Ulid } from "@core/domain";

/**
 * Time. Injected so that "expires in 10 minutes" is testable without waiting ten
 * minutes, and so that a test can assert on exact timestamps.
 */
export interface DnsResolver {
  /** TXT records at `name`, already joined out of their 255-byte chunks. */
  txt(name: string): Promise<string[]>;
  /** MX hosts at `name`, lowest preference first. */
  mx(name: string): Promise<string[]>;
}

export interface Clock {
  now(): Date;
}

/** Stable content digests used for replay-safe identifiers. */
export interface ContentHasher {
  /** Lowercase hexadecimal SHA-256 digest. */
  sha256(content: Uint8Array): Promise<string>;
}

export interface IdGenerator {
  ulid(): Ulid;
  /** A Message-ID for an outbound message, e.g. `<01J…@example.com>` sans brackets. */
  rfcMessageId(domain: string): RfcMessageId;
}

export interface Secrets {
  /** Opaque random token, used for API keys and webhook secrets. */
  generate(byteLength?: number): string;
  hash(plaintext: string): Promise<string>;
  /** Constant-time comparison. */
  verify(plaintext: string, hash: string): Promise<boolean>;
}
