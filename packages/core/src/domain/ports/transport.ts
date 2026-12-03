import type { Caller, EmailAddress, RfcMessageId, Ulid } from "@core/domain";

export interface MailTransport {
  dispatch(ctx: Caller, message: DispatchRequest): Promise<DispatchResult>;
}

export interface DispatchQueue {
  enqueue(ctx: Caller, deliveryId: Ulid): Promise<void>;
}

export interface WebhookSender {
  /** One delivery attempt. Throwing asks the queue to retry. */
  deliver(request: WebhookRequest): Promise<void>;
}

export interface WebhookRequest {
  readonly url: string;
  readonly secret: string;
  /** Unique per delivery attempt-set; the receiver dedupes on it. */
  readonly messageId: string;
  /** The serialized event. Signed verbatim — re-encoding it breaks the signature. */
  readonly body: string;
  readonly timestamp: Date;
}

export interface LoopbackSink {
  deliver(ctx: Caller, message: LoopbackMessage): Promise<void>;
}

export interface LoopbackMessage {
  readonly recipient: EmailAddress;
  readonly envelopeFrom: EmailAddress;
  /** The same bytes archived as the sent copy, so the two cannot disagree. */
  readonly raw: Uint8Array;
}

export interface DispatchRequest {
  readonly from: EmailAddress;
  readonly fromName: string | null;
  readonly to: readonly EmailAddress[];
  readonly cc: readonly EmailAddress[];
  readonly bcc: readonly EmailAddress[];
  readonly replyTo: EmailAddress | null;
  readonly subject: string;
  readonly text: string | null;
  readonly html: string | null;
  readonly messageId: RfcMessageId;
  readonly inReplyTo: RfcMessageId | null;
  readonly references: readonly RfcMessageId[];
  /** Extra headers. Cloudflare caps these at 16 KiB combined. */
  readonly headers: Readonly<Record<string, string>>;
  readonly attachments: readonly OutboundAttachment[];
  /** A test send that stays inside this deployment instead of reaching the provider. */
  readonly simulated: boolean;
}

export interface OutboundAttachment {
  readonly filename: string;
  readonly mime: string;
  readonly content: Uint8Array;
  readonly inline: boolean;
  readonly contentId: string | null;
}

export type DispatchResult =
  | {
      readonly ok: true;
      /** Provider-side id, used later to match delivery events. May be absent. */
      readonly providerMessageId: string | null;
      /** Recipients the provider accepted outright. */
      readonly accepted: readonly EmailAddress[];
      /** Recipients it queued for later attempts. */
      readonly queued: readonly EmailAddress[];
      /** Recipients it refused permanently, at send time. */
      readonly rejected: readonly EmailAddress[];
    }
  | {
      readonly ok: false;
      readonly error: string;
      /** True when a retry could plausibly succeed (5xx, throttling). */
      readonly retryable: boolean;
    };
