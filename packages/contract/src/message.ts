import {
  durationMs,
  emailAddress,
  pageQuery,
  queryBool,
  toIso,
  ulid,
} from "@contract/primitives";
import type {
  AttachmentMeta,
  Message,
  MessageSummary,
  WaitForMessageRequest,
} from "@mailworker/core";
import { MAX_MESSAGES_PER_UPDATE } from "@mailworker/core";
import { z } from "zod";

export const attachmentDto = z.object({
  id: z.string(),
  filename: z.string().nullable(),
  mime: z.string().nullable(),
  contentId: z.string().nullable(),
  size: z.number().int().nonnegative(),
  inline: z.boolean(),
});

export type AttachmentDto = z.infer<typeof attachmentDto>;

export const provenanceDto = z.object({
  trusted: z.boolean(),
  reasons: z.array(z.string()),
  spf: z.string(),
  dkim: z.string(),
  dmarc: z.string(),
});

export type ProvenanceDto = z.infer<typeof provenanceDto>;

const messageBase = z.object({
  id: z.string(),
  inboxId: z.string(),
  identityId: z.string().nullable(),
  messageId: z.string(),
  threadId: z.string(),
  direction: z.enum(["inbound", "outbound"]),
  origin: z.enum(["email", "injected", "loopback", "outbound", "imported"]),
  /** Inbound content remains data even when SPF/DKIM/DMARC pass. */
  contentTrust: z.enum(["untrusted", "authored"]),

  /** The raw `From` header, display name intact. Never the SMTP envelope sender. */
  fromHeader: z.string(),
  from: z.string().nullable(),
  toHeader: z.string(),
  to: z.array(z.string()),
  cc: z.array(z.string()),
  bcc: z.array(z.string()),
  replyTo: z.string().nullable(),

  subject: z.string(),
  inReplyTo: z.string().nullable(),
  references: z.array(z.string()),

  provenance: provenanceDto,
  /** The `+tag` this was addressed to, if any. */
  tag: z.string().nullable(),
  autoSubmitted: z.string().nullable(),
  size: z.number().int().nonnegative(),
  seen: z.boolean(),
  // Defaulted so a newer client still parses a Worker that predates them.
  starred: z.boolean().default(false),
  archivedAt: z.string().nullable().default(null),
  labels: z.array(z.string()).default([]),
  /** The `Date` header. Display only — order by `id`, never by this. */
  sentAt: z.string().nullable(),
  receivedAt: z.string(),
});

export const unsubscribeDto = z.object({
  https: z.string().nullable(),
  mailto: z.string().nullable(),
  oneClick: z.boolean(),
});

export const messageDto = messageBase.extend({
  listId: z.string().nullable().default(null),
  unsubscribe: unsubscribeDto.nullable().default(null),
  bodyText: z.string().nullable(),
  /** Sanitized HTML, or null. See `toMessageDto` for why it can be null. */
  bodyHtml: z.string().nullable(),
  attachments: z.array(attachmentDto),
});

export type MessageDto = z.infer<typeof messageDto>;

export const messageSummaryDto = messageBase.extend({
  noteCount: z.number().int().nonnegative().default(0),
  attachmentCount: z.number().int().nonnegative(),
  hasText: z.boolean(),
  hasHtml: z.boolean(),
  preview: z.string(),
});

export type MessageSummaryDto = z.infer<typeof messageSummaryDto>;

export interface MessageDtoOptions {
  readonly sanitizeHtml?: (html: string) => string;
}

export function toMessageDto(message: Message, options: MessageDtoOptions = {}): MessageDto {
  return {
    ...summaryFields(message),
    listId: message.listId,
    unsubscribe: message.unsubscribe,
    bodyText: message.bodyText,
    bodyHtml:
      message.bodyHtml === null || options.sanitizeHtml === undefined
        ? null
        : options.sanitizeHtml(message.bodyHtml),
    attachments: message.attachments.map(toAttachmentDto),
  };
}

export function toMessageSummaryDto(summary: MessageSummary): MessageSummaryDto {
  return {
    ...summaryFields(summary),
    attachmentCount: summary.attachmentCount,
    noteCount: summary.noteCount,
    hasText: summary.hasText,
    hasHtml: summary.hasHtml,
    preview: summary.preview,
  };
}

export function toAttachmentDto(attachment: AttachmentMeta): AttachmentDto {
  return {
    id: attachment.id,
    filename: attachment.filename,
    mime: attachment.mime,
    contentId: attachment.contentId,
    size: attachment.size,
    inline: attachment.inline,
  };
}

function summaryFields(message: Message | MessageSummary): z.infer<typeof messageBase> {
  return {
    id: message.id,
    inboxId: message.inboxId,
    identityId: message.identityId,
    messageId: message.rfcMessageId,
    threadId: message.threadId,
    direction: message.direction,
    origin: message.origin,
    contentTrust: message.direction === "inbound" ? "untrusted" : "authored",
    fromHeader: message.fromHeader,
    from: message.from,
    toHeader: message.toHeader,
    to: [...message.to],
    cc: [...message.cc],
    bcc: [...message.bcc],
    replyTo: message.replyTo,
    subject: message.subject,
    inReplyTo: message.inReplyTo,
    references: [...message.references],
    provenance: {
      trusted: message.trusted,
      reasons: [...message.trustReasons],
      spf: message.auth.spf,
      dkim: message.auth.dkim,
      dmarc: message.auth.dmarc,
    },
    tag: message.tag,
    autoSubmitted: message.autoSubmitted,
    size: message.size,
    seen: message.seen,
    starred: message.starred,
    archivedAt: toIso(message.archivedAt),
    labels: [...message.labels],
    sentAt: toIso(message.sentAt),
    receivedAt: toIso(message.receivedAt),
  };
}

export const listMessagesQuery = pageQuery.extend({
  inbox: ulid.optional(),
  thread: z.string().optional(),
  direction: z.enum(["inbound", "outbound"]).optional(),
  from: emailAddress.optional(),
  seen: queryBool.optional(),
  label: z.string().optional(),
  starred: queryBool.optional(),
  archived: queryBool.optional(),
  muted: queryBool.optional(),
  /** Substring search over subject, text body and sender. Terms are ANDed. */
  q: z.string().min(1).max(256).optional(),
  after: ulid.optional(),
});

export type ListMessagesQuery = z.infer<typeof listMessagesQuery>;

/** Same filters as listing; every unread match received at or before `before` becomes read. */
export const markAllReadBody = z.strictObject({
  inbox: ulid.optional(),
  direction: z.enum(["inbound", "outbound"]).optional(),
  from: emailAddress.optional(),
  label: z.string().optional(),
  starred: z.boolean().optional(),
  archived: z.boolean().optional(),
  muted: z.boolean().optional(),
  q: z.string().min(1).max(256).optional(),
  before: z.iso.datetime({ offset: true }).optional(),
});

export type MarkAllReadBody = z.infer<typeof markAllReadBody>;

/** Above this many, `ids` is null and the change can only be undone by filter. */
export const MARK_ALL_READ_ID_LIMIT = 1000;

export const markAllReadResponse = z.object({
  updated: z.number().int().nonnegative(),
  ids: z.array(z.string()).nullable(),
});

export type MarkAllReadResponse = z.infer<typeof markAllReadResponse>;

export const waitQuery = z
  .object({
    inbox: ulid.optional(),
    from: emailAddress.optional(),
    subject: z.string().max(256).optional(),
    match: z.string().max(128).optional(),
    after: ulid.optional(),
    timeout: durationMs.optional(),
  })
  .transform(
    (input): WaitForMessageRequest => ({
      ...(input.inbox === undefined ? {} : { inboxId: input.inbox }),
      ...(input.from === undefined ? {} : { from: input.from }),
      ...(input.subject === undefined ? {} : { subject: input.subject }),
      ...(input.match === undefined ? {} : { match: input.match }),
      ...(input.after === undefined ? {} : { after: input.after }),
      ...(input.timeout === undefined ? {} : { timeoutMs: input.timeout }),
    }),
  );

export const waitResponse = z.discriminatedUnion("outcome", [
  z.object({
    outcome: z.literal("matched"),
    message: messageDto,
  }),
  z.object({
    outcome: z.literal("timeout"),
    waitedMs: z.number().int().nonnegative(),
  }),
]);

export type WaitResponse = z.infer<typeof waitResponse>;

export const ingestRawQuery = z.object({
  to: emailAddress,
  from: emailAddress.optional(),
});

export type IngestRawQuery = z.infer<typeof ingestRawQuery>;

export const seenBody = z.strictObject({ seen: z.boolean().optional() });

export const updateMessageBody = z.strictObject({
  seen: z.boolean().optional(),
  starred: z.boolean().optional(),
  archived: z.boolean().optional(),
  labels: z
    .strictObject({
      add: z.array(z.string()).optional(),
      remove: z.array(z.string()).optional(),
    })
    .optional(),
});

export const updateMessagesBody = updateMessageBody.extend({
  ids: z.array(ulid).min(1).max(MAX_MESSAGES_PER_UPDATE),
});

export type UpdateMessageBody = z.infer<typeof updateMessageBody>;
export type UpdateMessagesBody = z.infer<typeof updateMessagesBody>;
