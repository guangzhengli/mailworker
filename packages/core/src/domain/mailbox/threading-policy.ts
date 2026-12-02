import { MAX_STORED_REFERENCES } from "@core/domain/mailbox/message";
import type { RfcMessageId } from "@core/domain/mailbox/message-id";
import { ThreadId } from "@core/domain/mailbox/message-id";

export interface ThreadResolutionInput {
  readonly ownMessageId: RfcMessageId;
  readonly inReplyTo: RfcMessageId | null;
  /** The `References` chain, oldest first, as RFC 5322 specifies. */
  readonly references: readonly RfcMessageId[];
  /** Thread id for every candidate id already in the store. */
  readonly known: ReadonlyMap<string, ThreadId>;
}

export type ThreadResolution =
  | { readonly threadId: ThreadId; readonly via: "in_reply_to" | "references" }
  | { readonly threadId: ThreadId; readonly via: "new_thread" };

export const ThreadingPolicy = {
  candidateIds(
    inReplyTo: RfcMessageId | null,
    references: readonly RfcMessageId[],
  ): RfcMessageId[] {
    const ordered: RfcMessageId[] = [];
    if (inReplyTo !== null) ordered.push(inReplyTo);
    const oldestCandidate = Math.max(0, references.length - MAX_STORED_REFERENCES);
    for (let i = references.length - 1; i >= oldestCandidate; i--) {
      ordered.push(references[i]!);
    }
    return [...new Set(ordered)];
  },

  resolve(input: ThreadResolutionInput): ThreadResolution {
    if (input.inReplyTo !== null) {
      const direct = input.known.get(input.inReplyTo);
      if (direct !== undefined) {
        return { threadId: direct, via: "in_reply_to" };
      }
    }

    const oldestCandidate = Math.max(0, input.references.length - MAX_STORED_REFERENCES);
    for (let i = input.references.length - 1; i >= oldestCandidate; i--) {
      const referenced = input.known.get(input.references[i]!);
      if (referenced !== undefined) {
        return { threadId: referenced, via: "references" };
      }
    }

    return { threadId: ThreadId.fromRoot(input.ownMessageId), via: "new_thread" };
  },
} as const;
