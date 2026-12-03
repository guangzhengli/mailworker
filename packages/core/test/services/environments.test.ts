import type { DeliveryService } from "@core/application";
import type { AgentIdentity, Caller } from "@core/domain";
import { Account, AgentIdentity as Identity, isDomainError } from "@core/domain";
import type { Harness } from "@core/testing";
import { createHarness, TEST_DOMAIN } from "@core/testing";
import { beforeEach, describe, expect, it } from "vitest";

let h: Harness;
let send: DeliveryService["send"];
let dispatch: DeliveryService["dispatch"];
const FROM = `agent@${TEST_DOMAIN}`;

beforeEach(async () => {
  h = createHarness();
  send = h.services.delivery.send;
  dispatch = h.services.delivery.dispatch;
  await h.seedInbox(FROM);
});

function inMode(mode: Caller["mode"]): Caller {
  return { ...h.ctx, mode };
}

async function seedIdentity(
  overrides: Partial<Parameters<typeof Identity.create>[0]> = {},
): Promise<AgentIdentity> {
  const identity = Identity.create({
    id: h.ids.ulid(),
    accountId: h.ctx.accountId,
    name: "reporter",
    now: h.clock.now(),
    ...overrides,
  });
  await h.deps.identities.insert(h.ctx, identity);
  return identity;
}

describe("test environments", () => {
  it("loops a dispatched send back through the inbound path", async () => {
    const ctx = inMode("test");
    const queued = await send(ctx, {
      from: FROM,
      to: ["user@corp.com"],
      subject: "Your code is 123456",
      text: "123456",
    });

    await dispatch(ctx, { deliveryId: queued.delivery.id });

    // The whole point: a development send is resolvable by `wait` without a
    // single message reaching the real recipient.
    expect(h.loopback.delivered).toHaveLength(1);
    expect(h.loopback.delivered[0]!.message.recipient).toBe("user@corp.com");
    expect(h.loopback.delivered[0]!.message.raw.byteLength).toBeGreaterThan(0);
  });

  it("gives the looped-back copy its own Message-ID", async () => {
    const ctx = inMode("test");
    const queued = await send(ctx, {
      from: FROM,
      to: ["user@corp.com"],
      subject: "Your code is 123456",
      text: "123456",
    });
    await dispatch(ctx, { deliveryId: queued.delivery.id });

    const built = h.mimeBuilder.specs;
    expect(built.length).toBeGreaterThanOrEqual(2);
    const ids = built.map((spec) => spec.messageId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.some((id) => id.includes(".loopback@"))).toBe(true);
  });

  it("synthesizes a delivered event, because no provider will send one", async () => {
    const ctx = inMode("test");
    const queued = await send(ctx, {
      from: FROM,
      to: ["user@corp.com"],
      subject: "Report",
      text: "Attached.",
    });

    const result = await dispatch(ctx, { deliveryId: queued.delivery.id });
    expect(result.outcome).toBe("dispatched");

    const stored = await h.deps.deliveries.findById(ctx, queued.delivery.id);
    // `delivered`, not `dispatched`: a test timeline that stopped at handoff
    // would read as stuck rather than as finished.
    expect(stored?.status).toBe("delivered");

    const events = await h.deps.deliveries.listDeliveryEvents(ctx, queued.delivery.id);
    expect(events.map((event) => event.type)).toEqual(["delivered"]);
    expect(events[0]!.terminal).toBe(true);
  });

  it("leaves a live environment alone", async () => {
    const queued = await send(h.ctx, {
      from: FROM,
      to: ["user@corp.com"],
      subject: "Report",
      text: "Attached.",
    });

    await dispatch(h.ctx, { deliveryId: queued.delivery.id });

    expect(h.loopback.delivered).toHaveLength(0);
    const stored = await h.deps.deliveries.findById(h.ctx, queued.delivery.id);
    expect(stored?.status).toBe("dispatched");
  });
});

describe("test recipients", () => {
  async function seedTestAccount(testRecipients: string[]): Promise<Caller> {
    const ctx = inMode("test");
    await h.deps.accounts.insert(
      Account.create({
        id: ctx.accountId,
        projectId: ctx.projectId,
        env: "test",
        name: "Test",
        mode: "test",
        testRecipients,
        now: h.clock.now(),
      }),
    );
    return ctx;
  }

  it("sends for real when every recipient is on the list", async () => {
    const ctx = await seedTestAccount(["*@corp.com"]);
    const queued = await send(ctx, {
      from: FROM,
      to: ["user@corp.com"],
      cc: ["lead@corp.com"],
      subject: "Hi",
      text: "Hi",
    });
    await dispatch(ctx, { deliveryId: queued.delivery.id });

    expect(h.transport.sent.at(-1)?.simulated).toBe(false);
    expect(h.loopback.delivered).toHaveLength(0);
    const stored = await h.deps.deliveries.findById(ctx, queued.delivery.id);
    expect(stored?.status).toBe("dispatched");
  });

  it("keeps the whole send inside when any recipient is off the list", async () => {
    const ctx = await seedTestAccount(["*@corp.com"]);
    const queued = await send(ctx, {
      from: FROM,
      to: ["user@corp.com", "customer@else.com"],
      subject: "Hi",
      text: "Hi",
    });
    await dispatch(ctx, { deliveryId: queued.delivery.id });

    expect(h.transport.sent.at(-1)?.simulated).toBe(true);
    expect(h.loopback.delivered).toHaveLength(2);
    const stored = await h.deps.deliveries.findById(ctx, queued.delivery.id);
    expect(stored?.status).toBe("delivered");
  });

  it("does not require an agent to have its own allowlist", async () => {
    const identity = await seedIdentity({ recipientAllowlist: null });
    const ctx = { ...inMode("test"), identityId: identity.id };
    const inbox = await h.seedInbox(`test-agent@${TEST_DOMAIN}`, { identityId: identity.id });

    const result = await send(ctx, {
      from: inbox.address,
      to: ["user@corp.com"],
      subject: "Hi",
      text: "Hi",
    });
    expect(result.outcome).toBe("queued");
  });

  it("normalizes the list and refuses something that is not an address", async () => {
    const ctx = await seedTestAccount([]);
    const updated = await h.services.identity.updateEnvironment(h.ctx, ctx.accountId, {
      testRecipients: [" Me@Corp.com ", "*@team.example", "me@corp.com", ""],
    });
    expect(updated.testRecipients).toEqual(["me@corp.com", "*@team.example"]);

    await expect(
      h.services.identity.updateEnvironment(h.ctx, ctx.accountId, {
        testRecipients: ["not-an-address"],
      }),
    ).rejects.toSatisfy(
      (error: unknown) => isDomainError(error) && error.code === "invalid_argument",
    );
  });
});

describe("console sends", () => {
  it("skips the approval hold, because the sender is the approver", async () => {
    const identity = await seedIdentity({ requireApproval: true });
    const ctx = { ...h.ctx, identityId: identity.id };
    const inbox = await h.seedInbox(`console-review@${TEST_DOMAIN}`, {
      identityId: identity.id,
    });

    const agent = await send(ctx, {
      from: inbox.address,
      to: ["user@corp.com"],
      subject: "From an agent",
      text: "Hi",
    });
    expect(agent.outcome).toBe("pending_approval");

    const console = await send(ctx, {
      from: inbox.address,
      to: ["user@corp.com"],
      subject: "From a human",
      text: "Hi",
      source: "console",
    });
    expect(console.outcome).toBe("queued");
    expect(console.delivery.source).toBe("console");
  });

  it("is metered against a provisioned identity rather than the admin session", async () => {
    const identity = await h.services.identity.ensureConsoleIdentity(h.ctx);
    expect(identity.name).toBe("console");
    expect(identity.managed).toBe(true);

    // Provisioned once, not on every send.
    const again = await h.services.identity.ensureConsoleIdentity(h.ctx);
    expect(again.id).toBe(identity.id);
    const inbox = await h.seedInbox(`console-metered@${TEST_DOMAIN}`, {
      identityId: identity.id,
    });

    const result = await send(
      { ...h.ctx, identityId: identity.id },
      {
        from: inbox.address,
        to: ["user@corp.com"],
        subject: "Hi",
        text: "Hi",
        source: "console",
      },
    );

    // The delivery names an identity, so "who sent this" survives the audit.
    // An unbound admin send would have left this null and skipped gates 3, 4 and 6.
    expect(result.delivery.identityId).toBe(identity.id);
  });

  it("still runs every rejecting gate", async () => {
    const identity = await seedIdentity({ recipientAllowlist: ["*@allowed.com"] });
    const ctx = { ...h.ctx, identityId: identity.id };
    const inbox = await h.seedInbox(`console-policy@${TEST_DOMAIN}`, {
      identityId: identity.id,
    });

    // A console send is not a way around the gates — only around the hold.
    await expect(
      send(ctx, {
        from: inbox.address,
        to: ["user@corp.com"],
        subject: "Hi",
        text: "Hi",
        source: "console",
      }),
    ).rejects.toSatisfy(
      (error: unknown) => isDomainError(error) && error.code === "send_rejected",
    );
  });
});
