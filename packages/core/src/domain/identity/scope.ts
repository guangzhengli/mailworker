import { invalidArgument } from "@core/domain/errors";

export type Scope =
  | "inbox:read"
  | "inbox:write"
  | "message:read"
  | "message:send"
  | "message:inject"
  | "message:approve"
  | "admin";

export const ALL_SCOPES: readonly Scope[] = [
  "inbox:read",
  "inbox:write",
  "message:read",
  "message:send",
  "message:inject",
  "message:approve",
  "admin",
];

export const Scope = {
  parse(input: string): Scope {
    if (!(ALL_SCOPES as readonly string[]).includes(input)) {
      throw invalidArgument(`Unknown scope: ${input}`, { input });
    }
    return input as Scope;
  },

  parseList(input: readonly string[]): Scope[] {
    return input.map((s) => Scope.parse(s));
  },

  /** `admin` implies every other scope. */
  satisfies(granted: readonly Scope[], required: Scope): boolean {
    return granted.includes("admin") || granted.includes(required);
  },
} as const;
