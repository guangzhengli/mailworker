import { invalidArgument } from "@core/domain/errors";
import type { DomainEvent, DomainEventType } from "@core/domain/events";
import type { AccountId } from "@core/domain/identity/account-id";
import type { Ulid } from "@core/domain/ulid";

export interface WebhookSubscription {
  readonly id: Ulid;
  readonly accountId: AccountId;
  readonly url: string;
  readonly secret: string;
  readonly events: readonly DomainEventType[];
  readonly enabled: boolean;
  readonly createdAt: Date;
}

export interface CreateWebhookInput {
  readonly id: Ulid;
  readonly accountId: AccountId;
  readonly url: string;
  readonly secret: string;
  readonly now: Date;
  readonly events?: readonly DomainEventType[];
}

export const WebhookSubscription = {
  create(input: CreateWebhookInput): WebhookSubscription {
    let url: URL;
    try {
      url = new URL(input.url);
    } catch {
      throw invalidArgument(`Not a valid webhook URL: ${input.url}`, { url: input.url });
    }
    if (url.protocol !== "https:") {
      throw invalidArgument("A webhook URL must be https.", { url: input.url });
    }

    return {
      id: input.id,
      accountId: input.accountId,
      url: url.toString(),
      secret: input.secret,
      events: input.events === undefined ? [] : [...input.events],
      enabled: true,
      createdAt: input.now,
    };
  },

  wants(subscription: WebhookSubscription, event: DomainEvent): boolean {
    if (!subscription.enabled) return false;
    return subscription.events.length === 0 || subscription.events.includes(event.type);
  },

  disable(subscription: WebhookSubscription): WebhookSubscription {
    return { ...subscription, enabled: false };
  },
} as const;

export const WebhookSignature = {
  /** Reject anything older than this. Five minutes is the spec's tolerance. */
  TOLERANCE_MS: 5 * 60 * 1000,

  /** `<id>.<unix seconds>.<body>` — what the HMAC is computed over. */
  signingInput(id: string, timestampSeconds: number, body: string): string {
    return `${id}.${timestampSeconds}.${body}`;
  },

  /** `v1,<base64 hmac>`. The version prefix is what makes rotation possible. */
  header(signatureBase64: string): string {
    return `v1,${signatureBase64}`;
  },

  fresh(timestampSeconds: number, now: Date): boolean {
    return Math.abs(now.getTime() - timestampSeconds * 1000) <= WebhookSignature.TOLERANCE_MS;
  },
} as const;
