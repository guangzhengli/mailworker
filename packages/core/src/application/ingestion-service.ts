import type { AttachmentMeta, DomainEvent, ThreadId } from "@core/domain";
import {
  AddressResolutionPolicy,
  BlobKeys,
  Caller,
  CROCKFORD,
  DomainError,
  encodeStoredMessageBody,
  Inbox,
  invalidArgument,
  ListUnsubscribe,
  MAX_STORED_ATTACHMENTS,
  MailboxAddress,
  Message,
  RfcMessageId,
  SenderTrust,
  ThreadingPolicy,
  Ulid,
  UNKNOWN_SENDER_AUTH,
} from "@core/domain";
import type {
  BlobStore,
  Clock,
  ContentHasher,
  DomainRepository,
  EventBus,
  IdGenerator,
  InboxRepository,
  MessageRepository,
  MimeParser,
  Waiter,
} from "@core/domain/ports";

export interface IngestionDeps {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly contentHasher: ContentHasher;
  readonly inboxes: InboxRepository;
  readonly messages: MessageRepository;
  readonly domains: DomainRepository;
  readonly blobs: BlobStore;
  readonly events: EventBus;
  readonly waiter: Waiter;
  readonly mimeParser: MimeParser;
}

export interface HistoricalImport {
  readonly timestamp: number;
  readonly sent: boolean;
  readonly seen: boolean;
  readonly starred: boolean;
  readonly archived: boolean;
}

function historicalId(time: number, random: Ulid): Ulid {
  let prefix = "";
  for (let i = 0; i < 10; i++) {
    prefix = CROCKFORD.charAt(time % 32) + prefix;
    time = Math.floor(time / 32);
  }
  return Ulid.parse(prefix + random.slice(10));
}

export interface IngestInboundEmailInput {
  readonly history?: HistoricalImport;
  /** Envelope recipient, from the Email Routing handler. */
  readonly recipient: string;
  /** Envelope sender. Recorded for diagnostics; the From header is authoritative. */
  readonly envelopeFrom: string;
  readonly raw: Uint8Array;
  /** Adapter-attested origin; caller payload cannot override this over HTTP. */
  readonly origin?: "email" | "injected" | "loopback";
}

export type IngestResult =
  | { readonly outcome: "stored"; readonly message: Message; readonly inbox: Inbox }
  | { readonly outcome: "duplicate"; readonly rfcMessageId: string; readonly id?: Ulid }
  | { readonly outcome: "unroutable"; readonly reason: string }
  | { readonly outcome: "inbox_unavailable"; readonly reason: string };

/** Cloudflare Email Routing rejects anything larger than this at SMTP time. */
export const MAX_INBOUND_MESSAGE_BYTES = 25 * 1024 * 1024;

export function createIngestionService(deps: IngestionDeps) {
  return {
    async ingest(ctx: Caller, input: IngestInboundEmailInput): Promise<IngestResult> {
      const h = input.history;
      Caller.require(ctx, h ? "admin" : "message:inject");
      if (input.raw.byteLength > MAX_INBOUND_MESSAGE_BYTES) {
        throw new DomainError(
          "message_too_large",
          `Inbound message is ${input.raw.byteLength} bytes, over the ${MAX_INBOUND_MESSAGE_BYTES} byte limit.`,
          { bytes: input.raw.byteLength, max: MAX_INBOUND_MESSAGE_BYTES },
        );
      }
      const now = deps.clock.now();
      const events: DomainEvent[] = [];

      const recipient = MailboxAddress.tryParse(input.recipient);
      if (recipient === null) {
        return { outcome: "unroutable", reason: "unparseable_recipient" };
      }

      const existing =
        !h && input.origin === "email" && deps.inboxes.findInboundTarget
          ? await deps.inboxes.findInboundTarget(ctx, recipient.matchKey)
          : await deps.inboxes.findByAddress(ctx, recipient.matchKey);
      if (h && (existing?.kind !== "persistent" || existing.address !== recipient.routeKey)) {
        throw invalidArgument("Select an existing permanent inbox.");
      }
      const routing = await deps.domains.findRouting(ctx, recipient.domain);
      const resolution = AddressResolutionPolicy.resolve({
        recipient,
        existingInboxId: existing?.id ?? null,
        routing,
      });

      if (resolution.kind === "unroutable") {
        if (h) return { outcome: "unroutable", reason: resolution.reason };
        await deps.events.publish([
          {
            type: "message.unroutable",
            accountId: ctx.accountId,
            occurredAt: now,
            recipient: recipient.matchKey,
            reason: resolution.reason,
          },
        ]);
        return { outcome: "unroutable", reason: resolution.reason };
      }

      let inbox: Inbox;
      if (resolution.kind === "autocreate") {
        inbox = Inbox.create({
          id: deps.ids.ulid(),
          accountId: ctx.accountId,
          address: resolution.address,
          kind: "ephemeral",
          identityId: !Caller.has(ctx, "admin") ? ctx.identityId : null,
          expiresAt: Inbox.expiryFromTtl(now, DEFAULT_AUTOCREATE_TTL_MS),
          now,
        });
        const { stored } = await deps.inboxes.insert(ctx, inbox);
        if (!stored) {
          const existing = await deps.inboxes.findByAddress(ctx, inbox.address);
          if (existing === null) {
            return { outcome: "inbox_unavailable", reason: "inbox_deleted" };
          }
          inbox = existing;
        } else {
          events.push({
            type: "inbox.created",
            accountId: ctx.accountId,
            occurredAt: now,
            inboxId: inbox.id,
            address: inbox.address,
            expiresAt: inbox.expiresAt,
          });
        }
      } else {
        const found =
          resolution.kind === "inbox" && existing !== null
            ? existing
            : await deps.inboxes.findById(ctx, resolution.inboxId);
        if (found === null) {
          return { outcome: "unroutable", reason: "no_such_inbox" };
        }
        inbox = found;
      }

      if (!Inbox.canReceive(inbox, now)) {
        // Read-only, not gone: the caller gets a diagnosable reason.
        return {
          outcome: "inbox_unavailable",
          reason: Inbox.isDeleted(inbox) ? "inbox_deleted" : "inbox_expired",
        };
      }

      if (
        !Caller.has(ctx, "admin") &&
        ctx.identityId !== null &&
        inbox.identityId !== ctx.identityId
      ) {
        return { outcome: "unroutable", reason: "no_such_inbox" };
      }

      const parsed = await deps.mimeParser.parse(input.raw);
      if (
        h &&
        (!Number.isSafeInteger(h.timestamp) ||
          h.timestamp < 0 ||
          h.timestamp > now.getTime() ||
          parsed.attachments.length > MAX_STORED_ATTACHMENTS)
      ) {
        throw invalidArgument("Invalid historical date or attachment count.");
      }
      const messageUlid = h ? historicalId(h.timestamp, deps.ids.ulid()) : deps.ids.ulid();
      const envelope = h?.sent ? null : recipient.routeKey;
      const rfcMessageId =
        parsed.rfcMessageId ??
        RfcMessageId.parse(`mw-${await deps.contentHasher.sha256(input.raw)}@${inbox.domain}`);

      if (h) {
        const previous = await deps.messages.findPlacement(
          ctx,
          inbox.id,
          envelope,
          rfcMessageId,
        );
        if (previous) {
          const raw = previous.rawKey && (await deps.blobs.get(ctx, previous.rawKey));
          if (
            !raw ||
            (await deps.contentHasher.sha256(raw)) !==
              (await deps.contentHasher.sha256(input.raw))
          ) {
            throw invalidArgument("Message-ID collision. Review both originals.");
          }
          return { outcome: "duplicate", rfcMessageId, id: previous.id };
        }
      }
      const candidates = ThreadingPolicy.candidateIds(parsed.inReplyTo, parsed.references);
      const known =
        candidates.length > 0
          ? await deps.messages.findThreadIds(ctx, candidates, inbox.id)
          : new Map<string, ThreadId>();
      const thread = ThreadingPolicy.resolve({
        ownMessageId: rfcMessageId,
        inReplyTo: parsed.inReplyTo,
        references: parsed.references,
        known,
      });

      const trust = SenderTrust.assess(parsed.auth);

      const rawKey = BlobKeys.rawMessage(ctx.accountId, messageUlid);
      const bodyKey = BlobKeys.messageBody(ctx.accountId, messageUlid);
      const attachments: AttachmentMeta[] = parsed.attachments.map((attachment) => {
        const attachmentId: Ulid = deps.ids.ulid();
        const key = BlobKeys.attachment(ctx.accountId, messageUlid, attachmentId);
        return {
          id: attachmentId,
          filename: attachment.filename,
          mime: attachment.mime,
          contentId: attachment.contentId,
          size: attachment.content.byteLength,
          inline: attachment.inline,
          storageKey: key,
        };
      });

      const message = Message.create({
        id: messageUlid,
        accountId: ctx.accountId,
        inboxId: inbox.id,
        identityId: inbox.identityId,
        rfcMessageId,
        envelopeRecipient: recipient.routeKey,
        threadId: thread.threadId,
        direction: h?.sent ? "outbound" : "inbound",
        origin: h ? "imported" : (input.origin ?? "email"),
        ...(h
          ? {
              seen: h.seen,
              starred: h.starred,
              archivedAt: h.archived ? new Date(h.timestamp) : null,
            }
          : {}),
        fromHeader: parsed.fromHeader,
        from: parsed.from,
        toHeader: parsed.toHeader,
        to: parsed.to,
        cc: parsed.cc,
        replyTo: parsed.replyTo,
        subject: parsed.subject,
        bodyText: parsed.bodyText,
        bodyHtml: parsed.bodyHtml,
        inReplyTo: parsed.inReplyTo,
        references: parsed.references,
        auth: h ? UNKNOWN_SENDER_AUTH : parsed.auth,
        trusted: !h && trust.trusted,
        trustReasons: h ? [] : trust.reasons,
        tag: resolution.tag,
        autoSubmitted: parsed.autoSubmitted,
        listId: parsed.listId,
        unsubscribe: ListUnsubscribe.parse(parsed.listUnsubscribe, parsed.listUnsubscribePost),
        rawKey,
        size: input.raw.byteLength,
        attachments,
        sentAt: parsed.sentAt,
        receivedAt: h ? new Date(h.timestamp) : now,
      });

      const writtenKeys: string[] = [];
      let stored: boolean;
      try {
        await deps.blobs.put(ctx, rawKey, input.raw, { contentType: "message/rfc822" });
        writtenKeys.push(rawKey);
        await deps.blobs.put(
          ctx,
          bodyKey,
          encodeStoredMessageBody({ bodyText: message.bodyText, bodyHtml: message.bodyHtml }),
          { contentType: "application/json" },
        );
        writtenKeys.push(bodyKey);
        for (const [index, meta] of message.attachments.entries()) {
          const attachment = parsed.attachments[index]!;
          await deps.blobs.put(ctx, meta.storageKey, attachment.content, {
            ...(meta.mime === null ? {} : { contentType: meta.mime }),
            ...(meta.filename === null ? {} : { filename: meta.filename }),
          });
          writtenKeys.push(meta.storageKey);
        }
        ({ stored } = await deps.messages.insert(ctx, message, { bodyKey }));
      } catch (error) {
        try {
          const committed = await deps.messages.findPlacement(
            ctx,
            inbox.id,
            envelope,
            rfcMessageId,
          );
          if (committed?.id !== message.id) await deps.blobs.delete(ctx, writtenKeys);
        } catch {
          // Unknown commit outcome: preserve blobs for the next retry/sweep.
        }
        throw error;
      }
      if (!stored) {
        await deps.blobs.delete(ctx, writtenKeys);
        if (h) throw invalidArgument("Concurrent import. Retry to verify the original.");
        await deps.events.publish([
          ...events,
          {
            type: "message.duplicate",
            accountId: ctx.accountId,
            occurredAt: now,
            rfcMessageId,
            inboxId: inbox.id,
          },
        ]);
        const winner = await deps.messages.findPlacement(
          ctx,
          inbox.id,
          recipient.routeKey,
          rfcMessageId,
        );
        if (winner !== null) await deps.waiter.notify(ctx, winner);
        return { outcome: "duplicate", rfcMessageId };
      }

      if (h) return { outcome: "stored", message, inbox };
      await deps.waiter.notify(ctx, message);
      await deps.events.publish([
        ...events,
        {
          type: "message.received",
          accountId: ctx.accountId,
          occurredAt: now,
          messageId: message.id,
          inboxId: inbox.id,
          threadId: message.threadId,
          from: message.from,
          subject: message.subject,
          trusted: message.trusted,
        },
      ]);

      return { outcome: "stored", message, inbox };
    },
  };
}

export type IngestionService = ReturnType<typeof createIngestionService>;

/** Inboxes minted by catch-all autocreate get a short life by default. */
export const DEFAULT_AUTOCREATE_TTL_MS = 24 * 60 * 60 * 1000;
