import type { EmailAddress } from "@core/domain/email-address";
import { AddressPattern } from "@core/domain/email-address";
import type { MailboxAddress } from "@core/domain/mailbox/mailbox-address";
import type { Ulid } from "@core/domain/ulid";

export type CatchAllMode = "reject" | "store" | "autocreate";

export interface DomainRouting {
  readonly domain: string;
  readonly catchAllMode: CatchAllMode;
  /** Required by `store`; where unmatched mail is filed. */
  readonly catchAllInboxId: Ulid | null;
  /** Required by `autocreate`; e.g. `agent-*@mail.example.com`. */
  readonly autocreatePattern: string | null;
  readonly sendingStatus: string;
  readonly dkimSelector: string | null;
}

export type AddressResolution =
  | { readonly kind: "inbox"; readonly inboxId: Ulid; readonly tag: string | null }
  | {
      readonly kind: "catch_all";
      readonly inboxId: Ulid;
      readonly tag: string | null;
    }
  | {
      readonly kind: "autocreate";
      readonly address: EmailAddress;
      readonly tag: string | null;
    }
  | { readonly kind: "unroutable"; readonly reason: UnroutableReason };

export type UnroutableReason =
  | "unknown_domain"
  | "no_such_inbox"
  | "catch_all_not_configured"
  | "autocreate_pattern_mismatch";

export interface ResolveAddressInput {
  readonly recipient: MailboxAddress;
  /** Inbox matching `recipient.matchKey`, if the caller found one. */
  readonly existingInboxId: Ulid | null;
  /** Routing config for `recipient.domain`, or null if we don't own it. */
  readonly routing: DomainRouting | null;
}

export const AddressResolutionPolicy = {
  resolve(input: ResolveAddressInput): AddressResolution {
    const { recipient, routing } = input;
    const tag = recipient.tag;

    if (input.existingInboxId !== null) {
      return { kind: "inbox", inboxId: input.existingInboxId, tag };
    }

    if (routing === null) {
      return { kind: "unroutable", reason: "unknown_domain" };
    }

    switch (routing.catchAllMode) {
      case "reject":
        return { kind: "unroutable", reason: "no_such_inbox" };

      case "store":
        return routing.catchAllInboxId === null
          ? { kind: "unroutable", reason: "catch_all_not_configured" }
          : { kind: "catch_all", inboxId: routing.catchAllInboxId, tag };

      case "autocreate": {
        if (routing.autocreatePattern === null) {
          return { kind: "unroutable", reason: "catch_all_not_configured" };
        }
        return AddressPattern.matches(routing.autocreatePattern, recipient.matchKey)
          ? { kind: "autocreate", address: recipient.matchKey, tag }
          : { kind: "unroutable", reason: "autocreate_pattern_mismatch" };
      }
    }
  },
} as const;
