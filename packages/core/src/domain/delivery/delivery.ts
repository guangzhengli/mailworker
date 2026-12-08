import { SENDING_LIMITS } from "@core/domain/delivery/sending-limits";
import type { EmailAddress } from "@core/domain/email-address";
import { DomainError, invalidArgument } from "@core/domain/errors";
import type { AccountId } from "@core/domain/identity/account-id";
import type { Ulid } from "@core/domain/ulid";

export type DeliveryStatus =
  | "draft"
  | "pending_approval"
  | "queued"
  | "dispatching"
  | "dispatched"
  | "deferred"
  | "delivered"
  | "bounced"
  | "complained"
  | "failed"
  | "rejected";

export type DeliverySource = "agent" | "console";

/** The six event types Cloudflare Email Sending publishes to a queue. */
export type DeliveryEventType =
  | "delivered"
  | "deferred"
  | "bounced"
  | "failed"
  | "rejected"
  | "complained";

const TRANSITIONS: Readonly<Record<DeliveryStatus, readonly DeliveryStatus[]>> = {
  draft: ["pending_approval", "queued", "rejected"],
  pending_approval: ["queued", "rejected"],
  queued: ["dispatching", "failed", "rejected"],
  dispatching: ["queued", "dispatched", "failed", "rejected"],
  dispatched: ["delivered", "deferred", "bounced", "complained", "failed", "rejected"],
  deferred: ["dispatched", "delivered", "bounced", "complained", "failed", "rejected"],
  delivered: ["complained"],
  bounced: [],
  complained: [],
  failed: [],
  rejected: [],
};

const TERMINAL: ReadonlySet<DeliveryStatus> = new Set<DeliveryStatus>([
  "bounced",
  "complained",
  "failed",
  "rejected",
]);

export interface Delivery {
  readonly id: Ulid;
  readonly accountId: AccountId;
  readonly inboxId: Ulid | null;
  /** The agent identity that authored it — the unit SendPolicy meters. */
  readonly identityId: Ulid | null;
  /** Set once the sent copy has been written to the message store. */
  readonly messageId: Ulid | null;
  readonly idempotencyKey: string | null;
  readonly metadata: Readonly<Record<string, string>>;
  readonly source: DeliverySource;

  readonly status: DeliveryStatus;
  readonly attempts: number;
  readonly recipients: readonly EmailAddress[];
  readonly payloadKey: string | null;
  /** Provider-side id, used to correlate incoming delivery events. */
  readonly providerMessageId: string | null;

  readonly rejectReason: string | null;
  readonly lastError: string | null;
  readonly approvedBy: string | null;
  readonly approvedAt: Date | null;
  /** Set when someone marks a failed send as handled; clears it from the issue count. */
  readonly resolvedAt: Date | null;
  readonly resolvedBy: string | null;

  readonly createdAt: Date;
  readonly updatedAt: Date;
  /** When `status` last changed. Used to discard out-of-order events. */
  readonly statusChangedAt: Date;
}

export interface CreateDeliveryInput {
  readonly id: Ulid;
  readonly accountId: AccountId;
  readonly recipients: readonly EmailAddress[];
  readonly now: Date;
  readonly inboxId?: Ulid | null;
  readonly identityId?: Ulid | null;
  readonly idempotencyKey?: string | null;
  readonly payloadKey?: string | null;
  readonly metadata?: Readonly<Record<string, string>>;
  readonly source?: DeliverySource;
}

export const Delivery = {
  MAX_RECIPIENTS: SENDING_LIMITS.MAX_RECIPIENTS,

  create(input: CreateDeliveryInput): Delivery {
    if (input.recipients.length === 0) {
      throw invalidArgument("An delivery message needs at least one recipient.");
    }
    if (input.recipients.length > SENDING_LIMITS.MAX_RECIPIENTS) {
      throw invalidArgument(
        `Too many recipients: ${input.recipients.length} (max ${SENDING_LIMITS.MAX_RECIPIENTS}).`,
        { count: input.recipients.length, max: SENDING_LIMITS.MAX_RECIPIENTS },
      );
    }
    return {
      id: input.id,
      accountId: input.accountId,
      inboxId: input.inboxId ?? null,
      identityId: input.identityId ?? null,
      messageId: null,
      idempotencyKey: input.idempotencyKey ?? null,
      metadata: Object.freeze({ ...input.metadata }),
      source: input.source ?? "agent",
      status: "draft",
      attempts: 0,
      recipients: [...input.recipients],
      payloadKey: input.payloadKey ?? null,
      providerMessageId: null,
      rejectReason: null,
      lastError: null,
      approvedBy: null,
      approvedAt: null,
      resolvedAt: null,
      resolvedBy: null,
      createdAt: input.now,
      updatedAt: input.now,
      statusChangedAt: input.now,
    };
  },

  canTransition(from: DeliveryStatus, to: DeliveryStatus): boolean {
    return TRANSITIONS[from].includes(to);
  },

  isTerminal(status: DeliveryStatus): boolean {
    return TERMINAL.has(status);
  },

  /** Statuses that count as an issue someone should look at. */
  PROBLEM_STATUSES: ["bounced", "failed", "rejected", "complained"] as const,

  isProblem(status: DeliveryStatus): boolean {
    return (Delivery.PROBLEM_STATUSES as readonly DeliveryStatus[]).includes(status);
  },

  transitionTo(
    delivery: Delivery,
    to: DeliveryStatus,
    now: Date,
    patch: Partial<
      Pick<
        Delivery,
        | "attempts"
        | "providerMessageId"
        | "rejectReason"
        | "lastError"
        | "approvedBy"
        | "approvedAt"
        | "messageId"
        | "payloadKey"
      >
    > = {},
  ): Delivery {
    if (!Delivery.canTransition(delivery.status, to)) {
      throw new DomainError(
        "invalid_state_transition",
        `Cannot move delivery message from ${delivery.status} to ${to}.`,
        { deliveryId: delivery.id, from: delivery.status, to },
      );
    }
    return {
      ...delivery,
      ...patch,
      status: to,
      updatedAt: now,
      statusChangedAt: now,
    };
  },

  requireApproval(delivery: Delivery, reason: string, now: Date): Delivery {
    return Delivery.transitionTo(delivery, "pending_approval", now, {
      rejectReason: null,
      lastError: reason,
    });
  },

  approve(delivery: Delivery, approvedBy: string, now: Date): Delivery {
    if (delivery.status !== "pending_approval") {
      throw new DomainError(
        "invalid_state_transition",
        `Only a pending_approval message can be approved (was ${delivery.status}).`,
        { deliveryId: delivery.id, status: delivery.status },
      );
    }
    return Delivery.transitionTo(delivery, "queued", now, {
      approvedBy,
      approvedAt: now,
      lastError: null,
    });
  },

  enqueue(delivery: Delivery, now: Date, payloadKey?: string): Delivery {
    return Delivery.transitionTo(
      delivery,
      "queued",
      now,
      payloadKey === undefined ? {} : { payloadKey },
    );
  },

  markDispatched(delivery: Delivery, providerMessageId: string | null, now: Date): Delivery {
    return Delivery.transitionTo(delivery, "dispatched", now, {
      providerMessageId,
      lastError: null,
    });
  },

  beginDispatch(delivery: Delivery, now: Date): Delivery {
    return Delivery.transitionTo(delivery, "dispatching", now, {
      attempts: delivery.attempts + 1,
      lastError: null,
    });
  },

  retryDispatch(delivery: Delivery, error: string, now: Date): Delivery {
    return Delivery.transitionTo(delivery, "queued", now, { lastError: error });
  },

  reject(delivery: Delivery, reason: string, now: Date): Delivery {
    return Delivery.transitionTo(delivery, "rejected", now, { rejectReason: reason });
  },

  fail(delivery: Delivery, error: string, now: Date): Delivery {
    return Delivery.transitionTo(delivery, "failed", now, { lastError: error });
  },

  attachSentCopy(delivery: Delivery, messageId: Ulid, now: Date): Delivery {
    return { ...delivery, messageId, updatedAt: now };
  },

  applyDeliveryEvent(
    delivery: Delivery,
    event: { type: DeliveryEventType; occurredAt: Date; detail?: string | null },
  ): ApplyEventResult {
    if (event.occurredAt.getTime() < delivery.statusChangedAt.getTime()) {
      return {
        applied: false,
        delivery,
        reason: "stale_event",
      };
    }
    const to: DeliveryStatus = event.type;
    if (!Delivery.canTransition(delivery.status, to)) {
      return {
        applied: false,
        delivery,
        reason: Delivery.isTerminal(delivery.status)
          ? "already_terminal"
          : "illegal_transition",
      };
    }
    const detail = event.detail ?? null;
    return {
      applied: true,
      delivery: Delivery.transitionTo(delivery, to, event.occurredAt, {
        ...(to === "rejected" ? { rejectReason: detail } : { lastError: detail }),
      }),
    };
  },
} as const;

export type ApplyEventResult =
  | { readonly applied: true; readonly delivery: Delivery }
  | {
      readonly applied: false;
      readonly delivery: Delivery;
      readonly reason: "stale_event" | "already_terminal" | "illegal_transition";
    };
