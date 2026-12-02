import { DomainError } from "@core/domain/errors";

export type EmailAddress = string & { readonly __brand: "EmailAddress" };

export interface HeaderAddress {
  /** The display name, unquoted, or null when the entry had none. */
  readonly name: string | null;
  /** The bare address, or null when the entry could not be parsed. */
  readonly address: EmailAddress | null;
  /** The entry as it appeared, for when `address` is null. */
  readonly raw: string;
}

const LOCAL = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/;
const DOMAIN =
  /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?)+$/;

export const MAX_ADDRESS_LENGTH = 320; // 64 local + @ + 255 domain

export const EmailAddress = {
  parse(input: string): EmailAddress {
    const trimmed = input.trim();
    if (trimmed.length === 0 || trimmed.length > MAX_ADDRESS_LENGTH) {
      throw new DomainError("invalid_email_address", `Not a valid email address: ${input}`, {
        input,
      });
    }
    const at = trimmed.lastIndexOf("@");
    if (at <= 0 || at === trimmed.length - 1) {
      throw new DomainError("invalid_email_address", `Not a valid email address: ${input}`, {
        input,
      });
    }
    const local = trimmed.slice(0, at);
    const domain = trimmed.slice(at + 1).toLowerCase();
    if (local.length > 64 || !LOCAL.test(local) || !DOMAIN.test(domain)) {
      throw new DomainError("invalid_email_address", `Not a valid email address: ${input}`, {
        input,
      });
    }
    return `${local}@${domain}` as EmailAddress;
  },

  tryParse(input: string): EmailAddress | null {
    try {
      return EmailAddress.parse(input);
    } catch {
      return null;
    }
  },

  fromHeader(header: string): EmailAddress | null {
    const angled = /<([^<>]+)>\s*$/.exec(header.trim());
    return EmailAddress.tryParse(angled?.[1] ?? header);
  },

  /** All bare addresses in a comma-separated header value. */
  listFromHeader(header: string): EmailAddress[] {
    if (header.trim() === "") return [];
    return splitHeaderList(header)
      .map((part) => EmailAddress.fromHeader(part))
      .filter((a): a is EmailAddress => a !== null);
  },

  parseHeaderList(header: string): HeaderAddress[] {
    if (header.trim() === "") return [];
    return splitHeaderList(header).map((raw) => ({
      name: displayNameFrom(raw),
      address: EmailAddress.fromHeader(raw),
      raw,
    }));
  },

  domain(address: EmailAddress): string {
    return address.slice(address.lastIndexOf("@") + 1);
  },

  localPart(address: EmailAddress): string {
    return address.slice(0, address.lastIndexOf("@"));
  },
} as const;

export const AddressPattern = {
  matches(pattern: string, address: EmailAddress): boolean {
    const at = pattern.lastIndexOf("@");
    if (at <= 0) return false;
    const localGlob = pattern.slice(0, at);
    const domainGlob = pattern.slice(at + 1).toLowerCase();

    const local = EmailAddress.localPart(address);
    const domain = EmailAddress.domain(address);

    return globMatches(localGlob, local) && globMatches(domainGlob, domain);
  },

  matchesAny(patterns: readonly string[], address: EmailAddress): boolean {
    return patterns.some((pattern) => AddressPattern.matches(pattern, address));
  },
} as const;

function globMatches(glob: string, value: string): boolean {
  if (glob === "*") return true;
  const source = glob
    .split("*")
    .map((segment) => segment.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${source}$`, "i").test(value);
}

function displayNameFrom(entry: string): string | null {
  const angled = /^([\s\S]*)<[^<>]+>$/.exec(entry.trim());
  if (angled === null) return null;
  const name = angled[1]!.trim();
  const unquoted = /^"([\s\S]*)"$/.exec(name)?.[1] ?? name;
  const unescaped = unquoted.replace(/\\([\s\S])/g, "$1").trim();
  return unescaped === "" ? null : unescaped;
}

/**
 * Split on commas that are not inside a quoted display name.
 * `"Doe, John" <j@x.com>, a@b.com` must yield two entries, not three.
 */
function splitHeaderList(header: string): string[] {
  const parts: string[] = [];
  let current = "";
  let inQuotes = false;
  for (let i = 0; i < header.length; i++) {
    const ch = header[i]!;
    if (ch === '"' && header[i - 1] !== "\\") {
      inQuotes = !inQuotes;
      current += ch;
    } else if (ch === "," && !inQuotes) {
      parts.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  parts.push(current);
  return parts.map((p) => p.trim()).filter((p) => p.length > 0);
}
