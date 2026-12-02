import type { Clock, ContentHasher, IdGenerator, Secrets } from "@mailworker/core";
import { RfcMessageId, Ulid } from "@mailworker/core";
import { monotonicFactory } from "ulid";

export class SystemClock implements Clock {
  now(): Date {
    return new Date();
  }
}

export class WebCryptoContentHasher implements ContentHasher {
  async sha256(content: Uint8Array): Promise<string> {
    const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(content));
    return [...new Uint8Array(digest)]
      .map((byte) => byte.toString(16).padStart(2, "0"))
      .join("");
  }
}

export class UlidGenerator implements IdGenerator {
  private readonly next = monotonicFactory();

  ulid(): Ulid {
    return Ulid.parse(this.next());
  }

  rfcMessageId(domain: string): RfcMessageId {
    return RfcMessageId.parse(`${this.next()}@${domain}`);
  }
}

export class WebCryptoSecrets implements Secrets {
  generate(byteLength = 24): string {
    const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
    return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  async hash(plaintext: string): Promise<string> {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(plaintext));
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }

  async verify(plaintext: string, hash: string): Promise<boolean> {
    const actual = await this.hash(plaintext);
    if (actual.length !== hash.length) return false;
    let diff = 0;
    for (let i = 0; i < actual.length; i++) {
      diff |= actual.charCodeAt(i) ^ hash.charCodeAt(i);
    }
    return diff === 0;
  }
}
