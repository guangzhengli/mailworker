import type { DeliveryStatus } from "@mailworker/core";
import type { MessageKey } from "@web/app/i18n";
import { useTranslations } from "use-intl";

export type Bucket = "waiting" | "moving" | "problem" | "done";

export const BUCKETS: readonly Bucket[] = ["waiting", "moving", "problem", "done"];

const MEMBERS: Readonly<Record<Bucket, readonly DeliveryStatus[]>> = {
  waiting: ["pending_approval"],
  moving: ["draft", "queued", "dispatching", "dispatched", "deferred"],
  // `complained` sits here rather than in `done`: the message arrived, but a
  // recipient marked it spam, and that is a problem to act on.
  problem: ["bounced", "failed", "rejected", "complained"],
  done: ["delivered"],
};

const OF_STATUS = new Map<DeliveryStatus, Bucket>(
  BUCKETS.flatMap((bucket) => MEMBERS[bucket].map((status) => [status, bucket] as const)),
);

export function statusesIn(bucket: Bucket): readonly DeliveryStatus[] {
  return MEMBERS[bucket];
}

export function bucketOf(status: DeliveryStatus): Bucket {
  return OF_STATUS.get(status) ?? "moving";
}

export function isBucket(value: string | null): value is Bucket {
  return value !== null && (BUCKETS as readonly string[]).includes(value);
}

export const BUCKET_LABEL = {
  waiting: "sent.bucket.waiting",
  moving: "sent.bucket.moving",
  problem: "sent.bucket.problem",
  done: "sent.bucket.done",
} as const satisfies Record<Bucket, MessageKey>;

const NEXT_STEP = {
  dispatching: "delivery.next.dispatching",
  bounced: "delivery.next.bounced",
  complained: "delivery.next.complained",
  rejected: "delivery.next.rejected",
  failed: "delivery.next.failed",
  deferred: "delivery.next.deferred",
} as const satisfies Partial<Record<DeliveryStatus, MessageKey>>;

export function nextStepFor(
  status: DeliveryStatus,
): (typeof NEXT_STEP)[keyof typeof NEXT_STEP] | null {
  return status in NEXT_STEP ? NEXT_STEP[status as keyof typeof NEXT_STEP] : null;
}

const REQUIRES_APPROVAL =
  /^(?:Identity|Agent) "(.+)" requires human approval for every send\.$/;

/** The policy's English reason for a hold, in the reader's language when we recognise it. */
export function useHeldReason(): (text: string | null) => string | null {
  const t = useTranslations();
  return (text) => {
    if (text === null) return null;
    const match = REQUIRES_APPROVAL.exec(text);
    return match === null ? text : t("held.requiresApproval", { agent: match[1] ?? "" });
  };
}
