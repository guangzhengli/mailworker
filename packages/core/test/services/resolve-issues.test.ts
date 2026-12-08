import type { Delivery, EmailAddress, Ulid } from "@core/domain";
import type { Harness } from "@core/testing";
import { createHarness, TEST_DOMAIN } from "@core/testing";
import { beforeEach, describe, expect, it } from "vitest";

let h: Harness;
const FROM = `agent@${TEST_DOMAIN}`;
const TO = "user@corp.com" as EmailAddress;
let bounces = 0;

async function bounced(): Promise<Delivery> {
  const queued = await h.services.delivery.send(h.ctx, {
    from: FROM,
    to: [TO],
    subject: "Report",
    text: "Body",
  });
  const result = await h.services.delivery.dispatch(h.ctx, { deliveryId: queued.delivery.id });
  if (result.outcome !== "dispatched") throw new Error("expected dispatched");
  h.clock.advance(1000);
  bounces += 1;
  await h.services.delivery.recordEvent(h.ctx, {
    eventId: `evt-bounce-${bounces}`,
    sourceDomain: TEST_DOMAIN,
    sourceZoneId: "zone-1",
    type: "bounced",
    providerMessageId: result.delivery.providerMessageId!,
    recipient: TO,
    occurredAt: h.clock.now(),
    terminal: true,
    bounceType: "soft",
    smtpResponse: "452 mailbox full",
  });
  const reloaded = await h.deps.deliveries.findById(h.ctx, result.delivery.id);
  if (reloaded?.status !== "bounced") throw new Error("expected bounced");
  return reloaded;
}

async function unresolvedIds(): Promise<Ulid[]> {
  const page = await h.services.delivery.list(h.ctx, { resolved: false });
  return page.items.map((delivery) => delivery.id);
}

beforeEach(async () => {
  h = createHarness();
  await h.seedInbox(FROM);
});

describe("resolving delivery issues", () => {
  it("marks one issue handled and can reopen it", async () => {
    const delivery = await bounced();

    const resolved = await h.services.delivery.resolve(h.ctx, delivery.id);
    expect(resolved.resolvedAt).toEqual(h.clock.now());
    expect(resolved.resolvedBy).toBe(h.ctx.subject);
    expect(await unresolvedIds()).not.toContain(delivery.id);

    const reopened = await h.services.delivery.reopen(h.ctx, delivery.id);
    expect(reopened.resolvedAt).toBeNull();
    expect(await unresolvedIds()).toContain(delivery.id);
  });

  it("refuses a send that is not an issue", async () => {
    const queued = await h.services.delivery.send(h.ctx, {
      from: FROM,
      to: [TO],
      subject: "Fine",
      text: "Body",
    });
    await expect(h.services.delivery.resolve(h.ctx, queued.delivery.id)).rejects.toMatchObject({
      code: "invalid_state_transition",
    });
  });

  it("resolves every issue up to a moment, leaving later ones open", async () => {
    const first = await bounced();
    const second = await bounced();
    const cutoff = h.clock.now();
    h.clock.advance(1000);
    const later = await bounced();

    const count = await h.services.delivery.resolveAll(h.ctx, { upTo: cutoff });
    expect(count).toBe(2);
    const open = await unresolvedIds();
    expect(open).toContain(later.id);
    expect(open).not.toContain(first.id);
    expect(open).not.toContain(second.id);

    expect(await h.services.delivery.resolveAll(h.ctx)).toBe(1);
    expect(await unresolvedIds()).toEqual([]);
  });

  it("needs the approve scope and an unbound key", async () => {
    const delivery = await bounced();
    await expect(
      h.services.delivery.resolve(h.withScopes(["message:read"]), delivery.id),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      h.services.delivery.resolveAll(h.asIdentity("agent-1", ["message:approve"])),
    ).rejects.toBeDefined();
  });
});
