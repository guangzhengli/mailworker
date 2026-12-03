import { AddressPattern, type EmailAddress } from "@core/domain/email-address";
import { invalidArgument } from "@core/domain/errors";
import type { AccountId } from "@core/domain/identity/account-id";

export type ProjectId = string & { readonly __brand: "ProjectId" };

const PROJECT_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export const ProjectId = {
  DEFAULT: "default" as ProjectId,

  parse(input: string): ProjectId {
    if (!PROJECT_PATTERN.test(input)) {
      throw invalidArgument(`Not a valid project id: ${input}`, { input });
    }
    return input as ProjectId;
  },
} as const;

export type AccountMode = "live" | "test";

/** The public head of an API key token. `mw_sbx` remains on keys minted before test and sandbox merged. */
export type KeyPrefix = "mw_live" | "mw_test";

export const ACCOUNT_MODES: readonly AccountMode[] = ["live", "test"];

export function isAccountMode(value: string): value is AccountMode {
  return (ACCOUNT_MODES as readonly string[]).includes(value);
}

export interface Account {
  readonly id: AccountId;
  readonly projectId: ProjectId;
  /** Slug shown in the environment switcher: `production`, `development`, … */
  readonly env: string;
  readonly name: string;
  readonly mode: AccountMode;
  /** In a test environment, the only recipients mail really goes out to. */
  readonly testRecipients: readonly string[];
  readonly createdAt: Date;
}

export interface CreateAccountInput {
  readonly id: AccountId;
  readonly projectId: ProjectId;
  readonly env: string;
  readonly name: string;
  readonly mode: AccountMode;
  readonly testRecipients?: readonly string[];
  readonly now: Date;
}

const ENV_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/;

export const Account = {
  create(input: CreateAccountInput): Account {
    if (!ENV_PATTERN.test(input.env)) {
      throw invalidArgument(`Not a valid environment name: ${input.env}`, { env: input.env });
    }
    if (input.name.trim().length === 0) {
      throw invalidArgument("An environment needs a name.");
    }
    return {
      id: input.id,
      projectId: input.projectId,
      env: input.env,
      name: input.name.trim(),
      mode: input.mode,
      testRecipients: Account.parseTestRecipients(input.testRecipients ?? []),
      createdAt: input.now,
    };
  },

  parseTestRecipients(patterns: readonly string[]): string[] {
    const cleaned = [
      ...new Set(patterns.map((pattern) => pattern.trim().toLowerCase())),
    ].filter((pattern) => pattern !== "");
    for (const pattern of cleaned) {
      if (!/^[^@\s]+@[^@\s]+$/.test(pattern)) {
        throw invalidArgument(`Not an address or *@domain pattern: ${pattern}`, { pattern });
      }
    }
    return cleaned;
  },

  /** A test environment only sends for real when every recipient is on its list. */
  sendsForReal(
    account: Pick<Account, "mode" | "testRecipients">,
    recipients: readonly EmailAddress[],
  ): boolean {
    if (account.mode === "live") return true;
    return (
      recipients.length > 0 &&
      recipients.every((recipient) =>
        AddressPattern.matchesAny(account.testRecipients, recipient),
      )
    );
  },

  keyPrefix(mode: AccountMode): KeyPrefix {
    return mode === "live" ? "mw_live" : "mw_test";
  },
} as const;
