import type {
  MarkAllReadResponse,
  UpdateMessageBody,
  WaitResponse,
} from "@mailworker/contract";
import {
  createNoteBody,
  ingestRawQuery,
  listMessagesQuery,
  MARK_ALL_READ_ID_LIMIT,
  markAllReadBody,
  seenBody,
  toMessageDto,
  toMessageSummaryDto,
  toNoteDto,
  updateMessageBody,
  updateMessagesBody,
  waitQuery,
} from "@mailworker/contract";
import type { MessageChange } from "@mailworker/core";
import { Caller, MAX_INBOUND_MESSAGE_BYTES, ThreadId, Ulid } from "@mailworker/core";
import { sanitizeHtml } from "@mailworker/mime";
import type { HttpEnv } from "@web/workers/http/env";
import { compact, failure, invalid } from "@web/workers/http/errors";
import { Hono } from "hono";

const dtoOptions = { sanitizeHtml: (html: string) => sanitizeHtml(html).html };

export const messages = new Hono<HttpEnv>()

  .get("/wait", async (c) => {
    const parsed = waitQuery.safeParse(c.req.query());
    if (!parsed.success) return invalid(c, parsed.error);

    const outcome = await c.var.services.mailbox.wait(c.var.caller, parsed.data);

    const body: WaitResponse =
      outcome.outcome === "timeout"
        ? { outcome: "timeout", waitedMs: outcome.waitedMs }
        : {
            outcome: "matched",
            message: toMessageDto(outcome.message, dtoOptions),
          };
    return c.json(body);
  })

  .get("/", async (c) => {
    const parsed = listMessagesQuery.safeParse(c.req.query());
    if (!parsed.success) return invalid(c, parsed.error);

    const { inbox, thread, ...rest } = parsed.data;
    const page = await c.var.services.mailbox.listMessages(
      c.var.caller,
      compact({
        ...rest,
        inboxId: inbox,
        threadId: thread === undefined ? undefined : ThreadId.parse(thread),
      }),
    );
    return c.json({ items: page.items.map(toMessageSummaryDto), cursor: page.cursor });
  })

  .post("/read", async (c) => {
    const parsed = markAllReadBody.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return invalid(c, parsed.error);
    const { inbox, before, ...filters } = parsed.data;
    const ids = await c.var.services.mailbox.markAllRead(
      c.var.caller,
      compact({ ...filters, inboxId: inbox }),
      before === undefined ? {} : { before: new Date(before) },
    );
    const body: MarkAllReadResponse = {
      updated: ids.length,
      ids: ids.length > MARK_ALL_READ_ID_LIMIT ? null : ids,
    };
    return c.json(body);
  })

  .patch("/", async (c) => {
    const parsed = updateMessagesBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return invalid(c, parsed.error);
    const { ids, ...body } = parsed.data;
    return c.json(
      await c.var.services.mailbox.updateMessages(c.var.caller, ids, messageChange(body)),
    );
  })

  .patch("/:id", async (c) => {
    const parsed = updateMessageBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return invalid(c, parsed.error);
    const id = Ulid.parse(c.req.param("id"));
    const { mailbox } = c.var.services;
    await mailbox.updateMessages(c.var.caller, [id], messageChange(parsed.data));
    return c.json(toMessageSummaryDto(await mailbox.getMessageSummary(c.var.caller, id)));
  })

  .get("/:id/notes", async (c) => {
    const items = await c.var.services.mailbox.listNotes(
      c.var.caller,
      Ulid.parse(c.req.param("id")),
    );
    return c.json({ items: items.map(toNoteDto) });
  })

  .post("/:id/notes", async (c) => {
    const parsed = createNoteBody.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return invalid(c, parsed.error);
    const note = await c.var.services.mailbox.addNote(
      c.var.caller,
      Ulid.parse(c.req.param("id")),
      parsed.data.body,
    );
    return c.json(toNoteDto(note), 201);
  })

  .get("/:id", async (c) => {
    const message = await c.var.services.mailbox.getMessage(
      c.var.caller,
      Ulid.parse(c.req.param("id")),
    );
    return c.json(toMessageDto(message, dtoOptions));
  })

  .get("/:id/raw", async (c) => {
    const id = Ulid.parse(c.req.param("id"));
    const raw = await c.var.services.mailbox.getRawMessage(c.var.caller, id);
    return c.body(raw as unknown as ArrayBuffer, 200, {
      "Content-Type": "message/rfc822",
      "Content-Disposition": `attachment; filename="${id}.eml"`,
    });
  })

  .get("/:id/attachments/:attachmentId", async (c) => {
    const { meta, content } = await c.var.services.mailbox.getAttachment(
      c.var.caller,
      Ulid.parse(c.req.param("id")),
      Ulid.parse(c.req.param("attachmentId")),
    );
    return c.body(content as unknown as ArrayBuffer, 200, {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename="${encodeURIComponent(meta.filename ?? meta.id)}"`,
    });
  })

  .post("/:id/seen", async (c) => {
    const parsed = seenBody.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return invalid(c, parsed.error);

    await c.var.services.mailbox.markSeen(
      c.var.caller,
      Ulid.parse(c.req.param("id")),
      parsed.data.seen ?? true,
    );
    return c.body(null, 204);
  });

function messageChange({ labels, ...state }: UpdateMessageBody): MessageChange {
  return compact({ ...state, addLabels: labels?.add, removeLabels: labels?.remove });
}

export const threads = new Hono<HttpEnv>().get("/:id", async (c) => {
  const thread = await c.var.services.mailbox.getThread(
    c.var.caller,
    ThreadId.parse(c.req.param("id")),
  );
  return c.json({ items: thread.map((m) => toMessageDto(m, dtoOptions)) });
});

export const ingest = new Hono<HttpEnv>()
  .post("/history", async (c) => {
    Caller.require(c.var.caller, "admin");
    const { inbox, timestamp, folder, seen, starred } = c.req.query();
    if (
      !inbox ||
      !timestamp ||
      !/^\d{1,13}$/.test(timestamp) ||
      !folder ||
      !["inbox", "sent", "archive", "spam", "trash", "drafts"].includes(folder) ||
      !["true", "false"].includes(seen ?? "") ||
      !["true", "false"].includes(starred ?? "")
    ) {
      return failure(c, "invalid_argument", "Invalid historical message metadata.");
    }
    const raw = await readBodyUpTo(c.req.raw, MAX_INBOUND_MESSAGE_BYTES);
    if (!raw?.byteLength)
      return failure(c, "invalid_argument", "Expected a nonempty MIME message up to 25 MiB.");
    const result = await c.var.services.ingestion.ingest(c.var.caller, {
      recipient: inbox,
      envelopeFrom: "",
      raw,
      history: {
        timestamp: Number(timestamp),
        sent: folder === "sent",
        seen: seen === "true",
        starred: starred === "true",
        archived: folder !== "inbox" && folder !== "sent",
      },
    });
    if (result.outcome === "stored")
      return c.json({ outcome: "stored", id: result.message.id }, 201);
    if (result.outcome === "duplicate") return c.json({ outcome: "duplicate", id: result.id });
    return failure(c, "invalid_argument", "Inbox unavailable.");
  })
  .post("/raw", async (c) => {
    const parsed = ingestRawQuery.safeParse(c.req.query());
    if (!parsed.success) return invalid(c, parsed.error);

    const declaredLength = Number(c.req.header("Content-Length"));
    if (Number.isFinite(declaredLength) && declaredLength > MAX_INBOUND_MESSAGE_BYTES) {
      return failure(
        c,
        "payload_too_large",
        `Raw message exceeds the ${MAX_INBOUND_MESSAGE_BYTES} byte limit.`,
        { max: MAX_INBOUND_MESSAGE_BYTES },
      );
    }

    const raw = await readBodyUpTo(c.req.raw, MAX_INBOUND_MESSAGE_BYTES);
    if (raw === null) {
      return failure(
        c,
        "payload_too_large",
        `Raw message exceeds the ${MAX_INBOUND_MESSAGE_BYTES} byte limit.`,
        { max: MAX_INBOUND_MESSAGE_BYTES },
      );
    }
    if (raw.byteLength === 0) {
      return failure(c, "invalid_argument", "Send the raw message as the request body.");
    }

    const result = await c.var.services.ingestion.ingest(c.var.caller, {
      recipient: parsed.data.to,
      envelopeFrom: parsed.data.from ?? "inject@localhost",
      raw,
      origin: "injected",
    });

    switch (result.outcome) {
      case "stored":
        return c.json(
          { outcome: "stored", message: toMessageDto(result.message, dtoOptions) },
          201,
        );
      case "duplicate":
        return c.json({ outcome: "duplicate", messageId: result.rfcMessageId });
      case "unroutable":
        return failure(c, "unroutable_address", `No inbox accepts mail at ${parsed.data.to}.`, {
          reason: result.reason,
        });
      case "inbox_unavailable":
        return failure(
          c,
          "inbox_expired",
          `The inbox at ${parsed.data.to} cannot receive mail.`,
          {
            reason: result.reason,
          },
        );
    }
  });

/** Read an untrusted request body without ever accepting more than `limit`. */
async function readBodyUpTo(request: Request, limit: number): Promise<Uint8Array | null> {
  if (request.body === null) return new Uint8Array();

  const reader = request.body.getReader();
  const declared = Number(request.headers.get("content-length"));
  let buffer = new Uint8Array(
    Number.isInteger(declared) && declared >= 0 && declared <= limit
      ? declared
      : Math.min(64 * 1024, limit),
  );
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const nextTotal = total + value.byteLength;
      if (nextTotal > limit) {
        await reader.cancel("payload too large");
        return null;
      }
      if (nextTotal > buffer.byteLength) {
        const capacity = Math.min(limit, Math.max(nextTotal, buffer.byteLength * 2));
        const grown = new Uint8Array(capacity);
        grown.set(buffer.subarray(0, total));
        buffer = grown;
      }
      buffer.set(value, total);
      total = nextTotal;
    }
  } finally {
    reader.releaseLock();
  }

  return buffer.subarray(0, total);
}
