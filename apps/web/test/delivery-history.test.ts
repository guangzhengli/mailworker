import type { AccountId, Delivery, DeliveryEvent, Ulid } from "@mailworker/core";
import { deliveryHistory } from "@web/app/delivery-history";
import { describe, expect, it } from "vitest";

const T0 = new Date("2026-12-07T10:00:00.000Z");
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);

function delivery(change: Partial<Delivery> = {}): Delivery {
  return {
    id: "01DELIVERY0000000000000000" as Ulid,
    accountId: "default" as AccountId,
    inboxId: null,
    identityId: null,
    messageId: null,
    idempotencyKey: null,
    metadata: {},
    source: "agent",
    status: "queued",
    attempts: 0,
    recipients: ["a@example.com" as Delivery["recipients"][number]],
    payloadKey: null,
    providerMessageId: null,
    rejectReason: null,
    lastError: null,
    approvedBy: null,
    approvedAt: null,
    resolvedAt: null,
    resolvedBy: null,
    createdAt: T0,
    updatedAt: T0,
    statusChangedAt: T0,
    ...change,
  };
}

function event(type: string, minutes: number): DeliveryEvent {
  return {
    id: `01EVENT${type}${minutes}` as Ulid,
    eventId: null,
    deliveryId: null,
    providerMessageId: null,
    recipient: null,
    sourceDomain: null,
    sourceZoneId: null,
    type,
    terminal: type !== "deferred",
    smtpCode: null,
    smtpEnhancedCode: null,
    smtpResponse: null,
    bounceType: null,
    bounceClassification: null,
    bounceReason: null,
    occurredAt: at(minutes),
    raw: null,
  } as DeliveryEvent;
}

const kinds = (steps: ReturnType<typeof deliveryHistory>) =>
  steps.map((step) =>
    step.kind === "event"
      ? step.event.type
      : step.kind === "waiting"
        ? `waiting:${step.for}`
        : step.kind,
  );

describe("deliveryHistory", () => {
  it("tells the whole story of a held send that was approved and retried", () => {
    const steps = deliveryHistory(
      delivery({
        status: "delivered",
        approvedAt: at(5),
        approvedBy: "admin",
        providerMessageId: "<p@x>",
      }),
      [event("delivered", 9), event("deferred", 7), event("deferred", 8)],
      at(6),
    );
    expect(kinds(steps)).toEqual([
      "created",
      "held",
      "approved",
      "submitted",
      "deferred",
      "deferred",
      "delivered",
    ]);
  });

  it("ends a person's rejection with the reason and never shows it as sent", () => {
    const steps = deliveryHistory(
      delivery({
        status: "rejected",
        rejectReason: "Too pushy (admin)",
        statusChangedAt: at(3),
      }),
      [],
      null,
    );
    expect(kinds(steps)).toEqual(["created", "held", "rejected"]);
    expect(steps.at(-1)).toMatchObject({ reason: "Too pushy (admin)", by: null, at: at(3) });
  });

  it("separates the reviewer from a dashboard rejection reason", () => {
    const steps = deliveryHistory(
      delivery({ status: "rejected", rejectReason: "Off brand (key:mw_live_ab12cd)" }),
      [],
      null,
    );
    expect(steps.at(-1)).toMatchObject({ reason: "Off brand", by: "key:mw_live_ab12cd" });
  });

  it("marks what is still to come", () => {
    expect(kinds(deliveryHistory(delivery({ status: "pending_approval" }), [], null))).toEqual([
      "created",
      "held",
      "waiting:approval",
    ]);
    expect(kinds(deliveryHistory(delivery({ status: "queued" }), [], null))).toEqual([
      "created",
      "waiting:send",
    ]);
    expect(kinds(deliveryHistory(delivery({ status: "dispatched" }), [], at(1)))).toEqual([
      "created",
      "submitted",
      "waiting:result",
    ]);
  });

  it("explains a failure that happened before the provider saw it", () => {
    const steps = deliveryHistory(
      delivery({ status: "failed", lastError: "timeout", statusChangedAt: at(2) }),
      [],
      null,
    );
    expect(kinds(steps)).toEqual(["created", "failed"]);
    expect(steps[1]).toMatchObject({ reason: "timeout" });
  });

  it("ends a resolved issue with who resolved it", () => {
    const steps = deliveryHistory(
      delivery({
        status: "failed",
        lastError: "timeout",
        statusChangedAt: at(2),
        resolvedAt: at(5),
        resolvedBy: "key:01KEY",
      }),
      [],
      null,
    );
    expect(kinds(steps)).toEqual(["created", "failed", "resolved"]);
    expect(steps[2]).toMatchObject({ at: at(5), by: "key:01KEY" });
  });
});
