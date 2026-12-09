import type { Inbox, Ulid } from "@core/domain";
import type { Harness } from "@core/testing";
import { createHarness, rawEmail, TEST_DOMAIN } from "@core/testing";
import { beforeEach, describe, expect, it } from "vitest";

let h: Harness;
let support: Inbox;
let sales: Inbox;
let sequence = 0;

async function receive(inbox: Inbox): Promise<Ulid> {
  sequence += 1;
  const result = await h.services.ingestion.ingest(h.ctx, {
    recipient: inbox.address,
    envelopeFrom: "sender@example.com",
    raw: rawEmail({
      from: "sender@example.com",
      to: inbox.address,
      messageId: `<m${sequence}@example.com>`,
    }),
  });
  if (result.outcome !== "stored") throw new Error("Expected a stored message.");
  h.clock.advance(1000);
  return result.message.id;
}

const unread = async (inbox?: Inbox) =>
  await h.services.mailbox.countMessages(h.ctx, {
    seen: false,
    ...(inbox === undefined ? {} : { inboxId: inbox.id }),
  });

beforeEach(async () => {
  h = createHarness();
  support = await h.seedInbox(`support@${TEST_DOMAIN}`);
  sales = await h.seedInbox(`sales@${TEST_DOMAIN}`);
});

describe("mark all as read", () => {
  it("only touches the view it was asked for", async () => {
    await receive(support);
    await receive(support);
    await receive(sales);

    const ids = await h.services.mailbox.markAllRead(h.ctx, { inboxId: support.id });

    expect(ids).toHaveLength(2);
    expect(await unread(support)).toBe(0);
    expect(await unread(sales)).toBe(1);
  });

  it("leaves mail that arrived after the cutoff unread", async () => {
    const early = await receive(support);
    const cutoff = new Date(h.clock.now().getTime() - 1);
    const late = await receive(support);

    const ids = await h.services.mailbox.markAllRead(h.ctx, {}, { before: cutoff });

    expect(ids).toEqual([early]);
    const left = await h.services.mailbox.listMessages(h.ctx, { seen: false });
    expect(left.items.map((message) => message.id)).toEqual([late]);
  });

  it("returns only what it changed, so undo leaves earlier reads alone", async () => {
    const already = await receive(support);
    await h.services.mailbox.markSeen(h.ctx, already);
    const fresh = await receive(support);

    expect(await h.services.mailbox.markAllRead(h.ctx)).toEqual([fresh]);
  });

  it("needs message:read", async () => {
    await expect(
      h.services.mailbox.markAllRead(h.withScopes(["inbox:read"])),
    ).rejects.toMatchObject({ code: "forbidden" });
  });
});
