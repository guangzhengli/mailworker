import { errorCode } from "@contract/errors";
import { emailAddress, toIso, ulid } from "@contract/primitives";
import type {
  AttachmentSpec,
  BatchSendItem,
  Delivery,
  DeliveryEvent,
  SendMessageRequest,
} from "@mailworker/core";
import { SENDING_LIMITS } from "@mailworker/core";
import { z } from "zod";

export const deliveryStatus = z.enum([
  "draft",
  "pending_approval",
  "queued",
  "dispatching",
  "dispatched",
  "deferred",
  "delivered",
  "bounced",
  "complained",
  "failed",
  "rejected",
]);

export const deliveryEventType = z.enum([
  "delivered",
  "deferred",
  "bounced",
  "failed",
  "rejected",
  "complained",
]);

export const attachmentInput = z
  .strictObject({
    filename: z.string().min(1).max(255),
    type: z.string().min(1).max(255).optional(),
    content: z.base64(),
    contentId: z.string().min(1).max(255).optional(),
  })
  .transform(
    (input): AttachmentSpec => ({
      filename: input.filename,
      mime: input.type ?? "application/octet-stream",
      content: input.content,
      inline: input.contentId !== undefined,
      contentId: input.contentId ?? null,
    }),
  );

export const metadataInput = z
  .record(z.string().min(1).max(64), z.string().max(512))
  .refine((value) => Object.keys(value).length <= 20, {
    message: "At most 20 metadata keys.",
  });

/** Shared validation for the body field and the `Idempotency-Key` header. */
export const idempotencyKey = z.string().min(1).max(255);

export const sendBody = z
  .strictObject({
    from: emailAddress,
    to: z.array(emailAddress).min(1).max(SENDING_LIMITS.MAX_RECIPIENTS),
    cc: z.array(emailAddress).max(SENDING_LIMITS.MAX_RECIPIENTS).optional(),
    bcc: z.array(emailAddress).max(SENDING_LIMITS.MAX_RECIPIENTS).optional(),
    subject: z.string().max(2000),
    text: z.string().optional(),
    html: z.string().optional(),
    replyTo: emailAddress.optional(),
    inReplyTo: ulid.optional(),
    headers: z.record(z.string().min(1), z.string()).optional(),
    attachments: z.array(attachmentInput).max(SENDING_LIMITS.MAX_ATTACHMENTS).optional(),
    metadata: metadataInput.optional(),
    idempotencyKey: idempotencyKey.optional(),
    automated: z.boolean().optional(),
  })
  .transform(
    (input): SendMessageRequest => ({
      from: input.from,
      to: input.to,
      subject: input.subject,
      ...(input.cc === undefined ? {} : { cc: input.cc }),
      ...(input.bcc === undefined ? {} : { bcc: input.bcc }),
      ...(input.text === undefined ? {} : { text: input.text }),
      ...(input.html === undefined ? {} : { html: input.html }),
      ...(input.replyTo === undefined ? {} : { replyTo: input.replyTo }),
      ...(input.inReplyTo === undefined ? {} : { inReplyToMessageId: input.inReplyTo }),
      ...(input.headers === undefined ? {} : { headers: input.headers }),
      ...(input.attachments === undefined ? {} : { attachments: input.attachments }),
      ...(input.metadata === undefined ? {} : { metadata: input.metadata }),
      ...(input.idempotencyKey === undefined ? {} : { idempotencyKey: input.idempotencyKey }),
      ...(input.automated === undefined ? {} : { automated: input.automated }),
    }),
  );

export const deliveryDto = z.object({
  id: z.string(),
  inboxId: z.string().nullable(),
  identityId: z.string().nullable(),
  messageId: z.string().nullable(),
  idempotencyKey: z.string().nullable(),
  metadata: z.record(z.string(), z.string()),
  status: deliveryStatus,
  attempts: z.number().int().nonnegative(),
  recipients: z.array(z.string()),
  providerMessageId: z.string().nullable(),
  rejectReason: z.string().nullable(),
  lastError: z.string().nullable(),
  approvedBy: z.string().nullable(),
  approvedAt: z.string().nullable(),
  resolvedBy: z.string().nullable().default(null),
  resolvedAt: z.string().nullable().default(null),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type DeliveryDto = z.infer<typeof deliveryDto>;

/** `payloadKey` stays off the wire for the same reason as a message's `rawKey`. */
export function toDeliveryDto(delivery: Delivery): DeliveryDto {
  return {
    id: delivery.id,
    inboxId: delivery.inboxId,
    identityId: delivery.identityId,
    messageId: delivery.messageId,
    idempotencyKey: delivery.idempotencyKey,
    metadata: { ...delivery.metadata },
    status: delivery.status,
    attempts: delivery.attempts,
    recipients: [...delivery.recipients],
    providerMessageId: delivery.providerMessageId,
    rejectReason: delivery.rejectReason,
    lastError: delivery.lastError,
    approvedBy: delivery.approvedBy,
    approvedAt: toIso(delivery.approvedAt),
    resolvedBy: delivery.resolvedBy,
    resolvedAt: toIso(delivery.resolvedAt),
    createdAt: toIso(delivery.createdAt),
    updatedAt: toIso(delivery.updatedAt),
  };
}

export const deliveryEventDto = z.object({
  id: z.string(),
  eventId: z.string().nullable(),
  type: z.string(),
  recipient: z.string().nullable(),
  sourceDomain: z.string().nullable(),
  sourceZoneId: z.string().nullable(),
  terminal: z.boolean(),
  smtpCode: z.string().nullable(),
  smtpEnhancedCode: z.string().nullable(),
  smtpResponse: z.string().nullable(),
  bounceType: z.enum(["hard", "soft"]).nullable(),
  bounceClassification: z.string().nullable(),
  bounceReason: z.string().nullable(),
  occurredAt: z.string(),
  raw: z.string().nullable(),
});

export type DeliveryEventDto = z.infer<typeof deliveryEventDto>;

export function toDeliveryEventDto(event: DeliveryEvent): DeliveryEventDto {
  return {
    id: event.id,
    eventId: event.eventId,
    type: event.type,
    recipient: event.recipient,
    sourceDomain: event.sourceDomain,
    sourceZoneId: event.sourceZoneId,
    terminal: event.terminal,
    smtpCode: event.smtpCode,
    smtpEnhancedCode: event.smtpEnhancedCode,
    smtpResponse: event.smtpResponse,
    bounceType: event.bounceType,
    bounceClassification: event.bounceClassification,
    bounceReason: event.bounceReason,
    occurredAt: toIso(event.occurredAt),
    raw: event.raw,
  };
}

export const deliveryTimelineDto = z.object({
  delivery: deliveryDto,
  events: z.array(deliveryEventDto),
});

export type DeliveryTimelineDto = z.infer<typeof deliveryTimelineDto>;

export const sendResponse = z.discriminatedUnion("outcome", [
  z.object({ outcome: z.literal("queued"), delivery: deliveryDto }),
  z.object({ outcome: z.literal("pending_approval"), delivery: deliveryDto }),
  z.object({ outcome: z.literal("duplicate"), delivery: deliveryDto }),
]);

export type SendResponse = z.infer<typeof sendResponse>;

export const sendBatchBody = z.strictObject({
  messages: z.array(sendBody).min(1).max(SENDING_LIMITS.MAX_BATCH),
});

export const sendBatchItem = z.discriminatedUnion("outcome", [
  z.object({ index: z.number().int(), outcome: z.literal("queued"), delivery: deliveryDto }),
  z.object({
    index: z.number().int(),
    outcome: z.literal("pending_approval"),
    delivery: deliveryDto,
  }),
  z.object({ index: z.number().int(), outcome: z.literal("duplicate"), delivery: deliveryDto }),
  z.object({
    index: z.number().int(),
    outcome: z.literal("error"),
    error: z.object({
      code: errorCode,
      message: z.string(),
      details: z.record(z.string(), z.unknown()),
    }),
  }),
]);

export const sendBatchResponse = z.object({
  items: z.array(sendBatchItem),
  accepted: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
});

export type SendBatchItem = z.infer<typeof sendBatchItem>;
export type SendBatchResponse = z.infer<typeof sendBatchResponse>;

export function toSendBatchItem(item: BatchSendItem): SendBatchItem {
  if (item.outcome === "error") {
    return {
      index: item.index,
      outcome: "error",
      error: { code: item.code, message: item.message, details: { ...item.details } },
    };
  }
  return { index: item.index, outcome: item.outcome, delivery: toDeliveryDto(item.delivery) };
}

export const listDeliveriesQuery = z.object({
  status: deliveryStatus.optional(),
  identity: ulid.optional(),
  /** Only failed, bounced, rejected or complained sends, still open or already resolved. */
  issue: z.enum(["open", "resolved"]).optional(),
  /** Subject, body or sender of the archived copy, or a recipient address. */
  q: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  cursor: ulid.optional(),
  order: z.enum(["asc", "desc"]).optional(),
});

export type ListDeliveriesQuery = z.infer<typeof listDeliveriesQuery>;

/** A human reviewer explicitly declines a held send. */
export const rejectDeliveryBody = z.strictObject({
  reason: z.string().trim().min(1).max(500).optional(),
});

export type RejectDeliveryBody = z.infer<typeof rejectDeliveryBody>;

/** Resolves every open issue whose status changed at or before `before` (default: now). */
export const resolveIssuesBody = z.strictObject({
  before: z.iso.datetime({ offset: true }).optional(),
  identity: ulid.optional(),
});

export type ResolveIssuesBody = z.infer<typeof resolveIssuesBody>;

export const resolveIssuesResponse = z.object({ resolved: z.number().int().nonnegative() });

export type ResolveIssuesResponse = z.infer<typeof resolveIssuesResponse>;

export const checkStatus = z.enum(["pass", "warn", "fail", "unknown"]);

export const checkDto = z.object({
  name: z.string(),
  status: checkStatus,
  detail: z.string(),
  fix: z.string().optional(),
});

export const domainDiagnosisDto = z.object({
  domain: z.string(),
  status: checkStatus,
  checks: z.array(checkDto),
});

export const diagnosticsDto = z.object({
  domains: z.array(domainDiagnosisDto),
  deployment: z.object({
    sendingConfigured: z.boolean(),
    dispatchQueueConfigured: z.boolean(),
  }),
});

export type CheckDto = z.infer<typeof checkDto>;
export type DomainDiagnosisDto = z.infer<typeof domainDiagnosisDto>;
export type DiagnosticsDto = z.infer<typeof diagnosticsDto>;
