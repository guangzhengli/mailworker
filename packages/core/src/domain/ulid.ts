import { DomainError } from "@core/domain/errors";

export type Ulid = string & { readonly __brand: "Ulid" };

const ULID_LENGTH = 26;
// Crockford base32 excludes I, L, O and U.
const ULID_PATTERN = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/;

export const Ulid = {
  parse(input: string): Ulid {
    const value = input.toUpperCase();
    if (value.length !== ULID_LENGTH || !ULID_PATTERN.test(value)) {
      throw new DomainError("invalid_ulid", `Not a valid ULID: ${input}`, { input });
    }
    return value as Ulid;
  },

  tryParse(input: string): Ulid | null {
    try {
      return Ulid.parse(input);
    } catch {
      return null;
    }
  },

  is(input: string): boolean {
    return Ulid.tryParse(input) !== null;
  },

  /** Lexicographic order == arrival order. Suitable for Array.prototype.sort. */
  compare(a: Ulid, b: Ulid): number {
    return a < b ? -1 : a > b ? 1 : 0;
  },
} as const;

/** Crockford base32, minus I/L/O/U. Exported for the deterministic test generator. */
export const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
