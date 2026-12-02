import { Inbox } from "@core/domain/mailbox/inbox";

export const DEFAULT_GRACE_PERIOD_MS = 24 * 60 * 60 * 1000;

export type RetentionAction =
  | { readonly action: "keep" }
  /** Past expiry, inside the grace period: readable, refuses new mail. */
  | { readonly action: "read_only"; readonly deleteAfter: Date }
  /** Past the grace period: delete the rows, then queue the blobs for sweeping. */
  | { readonly action: "purge" };

export interface RetentionInput {
  readonly inbox: Inbox;
  readonly now: Date;
  readonly gracePeriodMs?: number;
}

export const RetentionPolicy = {
  DEFAULT_GRACE_PERIOD_MS,

  decide(input: RetentionInput): RetentionAction {
    const grace = input.gracePeriodMs ?? DEFAULT_GRACE_PERIOD_MS;

    // An explicit delete skips the grace period — the caller already said so.
    if (Inbox.isDeleted(input.inbox)) {
      return { action: "purge" };
    }

    if (!Inbox.isExpired(input.inbox, input.now)) {
      return { action: "keep" };
    }

    const expiresAt = input.inbox.expiresAt;
    /* c8 ignore next -- isExpired already guarantees a non-null expiry */
    if (expiresAt === null) return { action: "keep" };

    const deleteAfter = new Date(expiresAt.getTime() + grace);
    return input.now.getTime() >= deleteAfter.getTime()
      ? { action: "purge" }
      : { action: "read_only", deleteAfter };
  },
} as const;
