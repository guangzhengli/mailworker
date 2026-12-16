import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { Caller, RetentionPolicy } from "@mailworker/core";
import { createDb, schema } from "@web/workers/adapters";
import { createContainer } from "@web/workers/container";
import entry from "@web/workers/entry";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

const DOMAIN = "mail.example.com";
const HOUR = 60 * 60 * 1000;
const GRACE = RetentionPolicy.DEFAULT_GRACE_PERIOD_MS;

const db = createDb(env.DB);

beforeEach(async () => {
  await db.batch([
    db.delete(schema.attachments),
    db.delete(schema.messages),
    db.delete(schema.labels),
    db.delete(schema.deliveryEvents),
    db.delete(schema.dispatchOutbox),
    db.delete(schema.deliveries),
    db.delete(schema.inboxes),
    db.delete(schema.domains),
  ]);
  const stale = await env.BLOBS.list();
  if (stale.objects.length > 0) {
    await env.BLOBS.delete(stale.objects.map((object) => object.key));
  }
  await db.insert(schema.domains).values({
    id: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
    accountId: "default",
    name: DOMAIN,
    zoneId: null,
    inboundEnabled: true,
    sendingStatus: "verified",
    catchallMode: "reject",
    catchallInbox: null,
    autocreatePattern: null,
    createdAt: new Date().toISOString(),
  });
});

function ctx() {
  const container = createContainer(env as unknown as Env);
  return {
    services: container.services,
    caller: Caller.system({
      accountId: container.defaultAccountId,
      projectId: container.projectId,
      mode: "live",
      subject: "system:test",
    }),
  };
}

async function expiredInboxWithMail(prefix: string, agoMs: number) {
  const { services, caller } = ctx();
  const inbox = await services.mailbox.createInbox(caller, {
    prefix,
    domain: DOMAIN,
    ttlMs: HOUR,
  });

  const raw = [
    "From: Sender <noreply@sender.test>",
    `To: ${inbox.address}`,
    "Subject: Receipt",
    `Message-ID: <${crypto.randomUUID()}@sender.test>`,
    "Date: Wed, 01 Jul 2026 12:00:00 +0000",
    "Content-Type: text/plain; charset=utf-8",
    "",
    "Nothing to see here.",
    "",
  ].join("\r\n");

  await entry.email(
    {
      from: "noreply@sender.test",
      to: inbox.address,
      raw: new Response(raw).body!,
      rawSize: raw.length,
      headers: new Headers(),
      setReject() {},
      forward: async () => {},
      reply: async () => {},
    } as unknown as ForwardableEmailMessage,
    env as unknown as Env,
  );

  // Backdate the expiry rather than waiting: the clock is the system clock here,
  // and the behaviour under test is the erasure, not the passage of time.
  await db
    .update(schema.inboxes)
    .set({ expiresAt: new Date(Date.now() - agoMs).toISOString() })
    .where(eq(schema.inboxes.id, inbox.id));

  return inbox;
}

describe("retention, against real D1 and R2", () => {
  it("erases the rows and the R2 objects together", async () => {
    await expiredInboxWithMail("sweepme", GRACE + HOUR);

    const before = await env.BLOBS.list({ prefix: "raw/default/" });
    expect(before.objects.length).toBeGreaterThan(0);

    const { services, caller } = ctx();
    const {
      items: [message],
    } = await services.mailbox.listMessages(caller);
    await services.mailbox.updateMessages(caller, [message!.id], {
      addLabels: ["Ephemeral issue"],
    });
    await services.mailbox.addNote(caller, message!.id, "Temporary diagnosis");
    expect(await db.select().from(schema.messageLabels)).toHaveLength(1);
    expect(await db.select().from(schema.messageNotes)).toHaveLength(1);
    const result = await services.mailbox.sweepExpired(caller);

    expect(result).toMatchObject({ purged: 1, failed: 0 });
    expect(await services.mailbox.listInboxes(caller, { includeExpired: true })).toMatchObject({
      items: [],
    });

    // The assertion the fast suite cannot make: R2 is actually empty, because
    // the keys came back from the same D1 statement that deleted the rows.
    const after = await env.BLOBS.list({ prefix: "raw/default/" });
    expect(after.objects).toEqual([]);

    // And the message rows went with it, rather than being orphaned by an
    // inbox delete that only touched one table.
    const rows = await db.select().from(schema.messages);
    expect(rows).toEqual([]);
    expect(await db.select().from(schema.messageLabels)).toEqual([]);
    expect(await db.select().from(schema.messageNotes)).toEqual([]);
  });

  it("leaves an inbox still inside its grace period alone", async () => {
    const inbox = await expiredInboxWithMail("recent", HOUR);

    const { services, caller } = ctx();
    expect(await services.mailbox.sweepExpired(caller)).toMatchObject({ purged: 0 });
    expect(await services.mailbox.getInbox(caller, inbox.id)).toMatchObject({ id: inbox.id });
  });

  it("runs from the cron entry point the deployment actually uses", async () => {
    await expiredInboxWithMail("viacron", GRACE + HOUR);

    const execution = createExecutionContext();
    await entry.scheduled!(
      {
        cron: "*/5 * * * *",
        scheduledTime: Date.parse("2026-08-12T12:00:00.000Z"),
        noRetry() {},
      } as ScheduledController,
      env as unknown as Env,
      execution,
    );
    await waitOnExecutionContext(execution);

    const { services, caller } = ctx();
    expect(await services.mailbox.listInboxes(caller, { includeExpired: true })).toMatchObject({
      items: [],
    });
    expect((await env.BLOBS.list({ prefix: "raw/default/" })).objects).toEqual([]);
  });

  it("re-publishes a stranded queued delivery from the durable outbox", async () => {
    const { services, caller } = ctx();
    const inbox = await services.mailbox.createInbox(caller, {
      prefix: "outbox",
      domain: DOMAIN,
      kind: "persistent",
    });
    await services.delivery.send(caller, {
      from: inbox.address,
      to: ["recipient@elsewhere.test"],
      subject: "Recover",
      text: "Queue publication will be reconciled.",
    });
    const execution = createExecutionContext();
    await entry.scheduled!(
      {
        cron: "*/5 * * * *",
        scheduledTime: Date.parse("2026-08-12T12:05:00.000Z"),
        noRetry() {},
      } as ScheduledController,
      env as unknown as Env,
      execution,
    );
    await waitOnExecutionContext(execution);

    // Cron republishes but retains the task until a queue consumer completes
    // both hand-off and archive.
    expect(await db.select().from(schema.dispatchOutbox)).toHaveLength(1);
  });
});

it("retains historical sent provenance without creating deliveries", async () => {
  const { services, caller } = ctx();
  const inbox = await services.mailbox.createInbox(caller, {
    address: "history@mail.example.com",
    kind: "persistent",
  });
  const result = await services.ingestion.ingest(caller, {
    recipient: inbox.address,
    envelopeFrom: "",
    raw: new TextEncoder().encode(
      "From: history@mail.example.com\r\nTo: recipient@example.com\r\nSubject: old\r\n\r\noriginal",
    ),
    history: {
      sent: true,
      seen: true,
      archived: false,
      starred: false,
      timestamp: 946684800000,
    },
  });
  expect(result.outcome).toBe("stored");
  const [row] = await db.select().from(schema.messages);
  expect(row).toMatchObject({
    direction: "outbound",
    origin: "imported",
    receivedAt: "2000-01-01T00:00:00.000Z",
  });
  expect(await db.select().from(schema.deliveries)).toHaveLength(0);
});

it("routes legacy addresses only for SMTP and preserves their original envelope", async () => {
  const { services, caller } = ctx();
  const make = (name: string) =>
    services.mailbox.createInbox(caller, {
      localPart: name,
      domain: DOMAIN,
      kind: "persistent",
    });
  const old = await make("legacy");
  const target = await make("current");
  await db
    .update(schema.inboxes)
    .set({ inboundTargetId: target.id })
    .where(eq(schema.inboxes.id, old.id));
  const input = {
    recipient: old.address,
    envelopeFrom: "sender@example.org",
    raw: new TextEncoder().encode("From: sender@example.org\r\nSubject: hello\r\n\r\nbody"),
  };
  await expect(
    services.ingestion.ingest(caller, { ...input, origin: "email" }),
  ).resolves.toMatchObject({
    outcome: "stored",
    message: { inboxId: target.id, envelopeRecipient: old.address },
  });
  await expect(
    services.ingestion.ingest(caller, { ...input, origin: "injected" }),
  ).resolves.toMatchObject({ outcome: "stored", message: { inboxId: old.id } });
});
