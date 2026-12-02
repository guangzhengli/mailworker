import type { LoopVerdict } from "@core/domain/delivery/loop-breaker-policy";
import type { EmailAddress } from "@core/domain/email-address";
import type { DomainErrorCode } from "@core/domain/errors";
import { DomainError } from "@core/domain/errors";
import type { AccountMode } from "@core/domain/identity/account";
import { Account } from "@core/domain/identity/account";
import { AgentIdentity } from "@core/domain/identity/agent-identity";
import { Scope } from "@core/domain/identity/scope";

export type SendDecision =
  | { readonly kind: "allow" }
  | { readonly kind: "require_approval"; readonly reason: string }
  | {
      readonly kind: "reject";
      readonly code: DomainErrorCode;
      readonly reason: string;
      readonly details: Readonly<Record<string, unknown>>;
    };

export interface SendPolicyInput {
  readonly scopes: readonly Scope[];
  /** The environment's send semantics. `test` makes the allowlist mandatory. */
  readonly mode: AccountMode;
  readonly identity: AgentIdentity | null;
  readonly from: EmailAddress;
  readonly recipients: readonly EmailAddress[];
  /** Recipients found on the suppression list. Resolved by the caller. */
  readonly suppressedRecipients: readonly EmailAddress[];
  /** Messages this identity has already sent in the current quota window. */
  readonly sentInWindow: number;
  readonly loop: LoopVerdict;
}

export const SendPolicy = {
  evaluate(input: SendPolicyInput): SendDecision {
    if (!Scope.satisfies(input.scopes, "message:send")) {
      return reject("forbidden", "This credential lacks the message:send scope.", {
        required: "message:send",
      });
    }

    if (input.identity === null && !Scope.satisfies(input.scopes, "admin")) {
      return reject(
        "forbidden",
        "This credential may send but is not bound to an agent identity, so no " +
          "quota, sender rule or recipient allowlist applies to it. Mint it with " +
          "`keys create --identity <name>`.",
        { required: "identity" },
      );
    }

    if (input.identity !== null && !AgentIdentity.canSendAs(input.identity, input.from)) {
      return reject(
        "send_rejected",
        `Identity "${input.identity.name}" may not send as ${input.from}.`,
        { from: input.from, sendAs: input.identity.sendAs },
      );
    }

    const identity = input.identity;
    if (identity !== null) {
      // In a `test` environment the allowlist stops being optional. The whole
      // point of that mode is that it sends for real, which makes an identity
      // with no allowlist a development agent that can mail a customer.
      if (Account.requiresAllowlist(input.mode) && identity.recipientAllowlist === null) {
        return reject(
          "send_rejected",
          `Identity "${identity.name}" has no recipient allowlist, and a test ` +
            "environment sends for real. Give it one, or move it to a sandbox environment.",
          { mode: input.mode, identity: identity.name },
        );
      }

      const blocked = input.recipients.filter(
        (recipient) => !AgentIdentity.canSendTo(identity, recipient),
      );
      if (blocked.length > 0) {
        return reject(
          "send_rejected",
          `Identity "${identity.name}" may not send to ${blocked.join(", ")}.`,
          { blocked, allowlist: identity.recipientAllowlist },
        );
      }
    }

    // Sending here would bounce or draw a complaint, and both damage the
    // account's sending reputation.
    if (input.suppressedRecipients.length > 0) {
      return reject(
        "suppressed_recipient",
        `Recipients are suppressed: ${input.suppressedRecipients.join(", ")}.`,
        { suppressed: input.suppressedRecipients },
      );
    }

    const quota = input.identity?.dailySendQuota ?? null;
    if (quota !== null && input.sentInWindow >= quota) {
      return reject(
        "quota_exceeded",
        `Identity "${input.identity?.name}" reached its quota of ${quota} messages.`,
        { quota, sent: input.sentInWindow },
      );
    }

    if (input.loop.looping) {
      return reject("loop_detected", input.loop.detail ?? "Send would form a mail loop.", {
        reason: input.loop.reason,
      });
    }

    if (input.identity?.requireApproval === true) {
      return {
        kind: "require_approval",
        reason: `Identity "${input.identity.name}" requires human approval for every send.`,
      };
    }

    return { kind: "allow" };
  },

  toError(decision: Extract<SendDecision, { kind: "reject" }>): DomainError {
    return new DomainError(decision.code, decision.reason, { ...decision.details });
  },
} as const;

function reject(
  code: DomainErrorCode,
  reason: string,
  details: Record<string, unknown>,
): SendDecision {
  return { kind: "reject", code, reason, details };
}
