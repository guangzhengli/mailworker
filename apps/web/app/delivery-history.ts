import type { Delivery, DeliveryEvent } from "@mailworker/core";

export type HistoryStep =
  | { readonly kind: "created"; readonly at: Date }
  | { readonly kind: "held"; readonly at: Date; readonly reason: string | null }
  | { readonly kind: "approved"; readonly at: Date; readonly by: string | null }
  | {
      readonly kind: "rejected";
      readonly at: Date;
      readonly reason: string;
      readonly by: string | null;
    }
  | { readonly kind: "submitted"; readonly at: Date | null }
  | { readonly kind: "failed"; readonly at: Date; readonly reason: string | null }
  | { readonly kind: "event"; readonly at: Date; readonly event: DeliveryEvent }
  | { readonly kind: "resolved"; readonly at: Date; readonly by: string | null }
  | { readonly kind: "waiting"; readonly for: "approval" | "send" | "result" };

const SUBMITTED = new Set(["dispatched", "deferred", "delivered", "bounced", "complained"]);
const AWAITING_RESULT = new Set(["dispatched", "deferred"]);

/** Our own lifecycle steps merged with the provider's events, oldest first. */
export function deliveryHistory(
  delivery: Delivery,
  events: readonly DeliveryEvent[],
  submittedAt: Date | null,
): HistoryStep[] {
  const steps: HistoryStep[] = [{ kind: "created", at: delivery.createdAt }];
  const status = delivery.status;
  const rejectedByPerson = status === "rejected" && delivery.rejectReason !== null;

  if (status === "pending_approval" || delivery.approvedAt !== null || rejectedByPerson) {
    steps.push({
      kind: "held",
      at: delivery.createdAt,
      reason: status === "pending_approval" ? delivery.lastError : null,
    });
  }
  if (delivery.approvedAt !== null) {
    steps.push({ kind: "approved", at: delivery.approvedAt, by: delivery.approvedBy });
  }
  if (rejectedByPerson) {
    steps.push({
      kind: "rejected",
      at: delivery.statusChangedAt,
      ...splitReviewer(delivery.rejectReason ?? ""),
    });
  }

  if (submittedAt !== null || delivery.providerMessageId !== null || SUBMITTED.has(status)) {
    steps.push({ kind: "submitted", at: submittedAt });
  }

  const sorted = [...events].sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
  for (const event of sorted) steps.push({ kind: "event", at: event.occurredAt, event });

  if (status === "failed" && !sorted.some((event) => event.type === "failed")) {
    steps.push({ kind: "failed", at: delivery.statusChangedAt, reason: delivery.lastError });
  }

  if (delivery.resolvedAt !== null) {
    steps.push({ kind: "resolved", at: delivery.resolvedAt, by: delivery.resolvedBy });
  }

  if (status === "pending_approval") steps.push({ kind: "waiting", for: "approval" });
  else if (status === "queued" || status === "dispatching" || status === "draft") {
    steps.push({ kind: "waiting", for: "send" });
  } else if (AWAITING_RESULT.has(status)) steps.push({ kind: "waiting", for: "result" });

  return steps;
}

/** A dashboard rejection is stored as `<reason> (<subject>)`; split the reviewer back out. */
export function splitReviewer(reason: string): { reason: string; by: string | null } {
  const match = /^(.*) \(((?:key|system):[^)]+)\)$/s.exec(reason);
  return match === null
    ? { reason, by: null }
    : { reason: match[1] ?? "", by: match[2] ?? null };
}
