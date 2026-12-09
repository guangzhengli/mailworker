import { env, SELF } from "cloudflare:test";
import type { InboxDto, MarkAllReadResponse, MessageSummaryDto } from "@mailworker/contract";
import { createDb, schema } from "@web/workers/adapters";
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";

const ADMIN_KEY = "test-bootstrap-key";
const DOMAIN = "mail.example.com";
const db = createDb(env.DB);

beforeEach(async () => {
  await db.batch([
    db.delete(schema.attachments),
    db.delete(schema.messages),
    db.delete(schema.inboxes),
    db.delete(schema.domains),
  ]);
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

async function api(path: string, init: RequestInit = {}): Promise<Response> {
  return await SELF.fetch(`https://mailworker.test${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${ADMIN_KEY}`, ...(init.headers ?? {}) },
  });
}

async function inbox(prefix: string): Promise<InboxDto> {
  const response = await api("/v1/inboxes", {
    method: "POST",
    body: JSON.stringify({ prefix, domain: DOMAIN, kind: "persistent" }),
  });
  return (await response.json()) as InboxDto;
}

async function receive(to: InboxDto, receivedAt?: string): Promise<string> {
  const raw = [
    "From: sender@example.com",
    `To: ${to.address}`,
    "Subject: Hello",
    `Message-ID: <${crypto.randomUUID()}@example.com>`,
    "",
    "Body",
  ].join("\r\n");
  const response = await api(`/v1/ingest/raw?to=${encodeURIComponent(to.address)}`, {
    method: "POST",
    body: raw,
  });
  const body = (await response.json()) as { message: { id: string } };
  if (receivedAt !== undefined) {
    await db
      .update(schema.messages)
      .set({ receivedAt })
      .where(eq(schema.messages.id, body.message.id));
  }
  return body.message.id;
}

async function unread(of: InboxDto): Promise<string[]> {
  const page = (await (await api(`/v1/messages?inbox=${of.id}&seen=false`)).json()) as {
    items: MessageSummaryDto[];
  };
  return page.items.map((message) => message.id);
}

async function markAllRead(body: Record<string, unknown>): Promise<MarkAllReadResponse> {
  const response = await api("/v1/messages/read", {
    method: "POST",
    body: JSON.stringify(body),
  });
  expect(response.status).toBe(200);
  return (await response.json()) as MarkAllReadResponse;
}

describe("POST /v1/messages/read", () => {
  it("marks one address read and leaves the others", async () => {
    const support = await inbox("support");
    const sales = await inbox("sales");
    const first = await receive(support);
    const second = await receive(support);
    const other = await receive(sales);

    const result = await markAllRead({ inbox: support.id });

    expect(result.updated).toBe(2);
    expect([...(result.ids ?? [])].sort()).toEqual([first, second].sort());
    expect(await unread(support)).toEqual([]);
    expect(await unread(sales)).toEqual([other]);
  });

  it("stops at the cutoff so mail that arrived later stays unread", async () => {
    const support = await inbox("support");
    await receive(support, "2026-01-01T00:00:00.000Z");
    const later = await receive(support, "2026-03-01T00:00:00.000Z");

    const result = await markAllRead({ before: "2026-02-01T00:00:00.000Z" });

    expect(result.updated).toBe(1);
    expect(await unread(support)).toEqual([later]);
  });

  it("rejects an unknown filter", async () => {
    const response = await api("/v1/messages/read", {
      method: "POST",
      body: JSON.stringify({ everything: true }),
    });
    expect(response.status).toBe(400);
  });
});
