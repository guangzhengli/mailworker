import { invalidArgument } from "@core/domain/errors";

export type AccountId = string & { readonly __brand: "AccountId" };

const PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export const AccountId = {
  /** The single account of a single-tenant deployment. */
  DEFAULT: "default" as AccountId,

  parse(input: string): AccountId {
    if (!PATTERN.test(input)) {
      throw invalidArgument(`Not a valid account id: ${input}`, { input });
    }
    return input as AccountId;
  },
} as const;
