import { EmailAddress } from "@core/domain/email-address";
import { DomainError } from "@core/domain/errors";

export interface MailboxAddress {
  readonly localPart: string;
  /** The `+tag` portion, if any. Carried through as a label on the message. */
  readonly tag: string | null;
  readonly domain: string;
  /** Tag-stripped, lowercased. The inbox lookup key. */
  readonly matchKey: EmailAddress;
  readonly routeKey: EmailAddress;
  /** The address exactly as it arrived (tag included, original case). */
  readonly original: EmailAddress;
}

export const MailboxAddress = {
  parse(input: string): MailboxAddress {
    const address = EmailAddress.parse(input);
    const at = address.lastIndexOf("@");
    const rawLocal = address.slice(0, at);
    const domain = address.slice(at + 1);

    const plus = rawLocal.indexOf("+");
    const localPart = plus === -1 ? rawLocal : rawLocal.slice(0, plus);
    const tag = plus === -1 ? null : rawLocal.slice(plus + 1);

    if (localPart.length === 0) {
      throw new DomainError(
        "invalid_email_address",
        `Address has an empty local part before its tag: ${input}`,
        { input },
      );
    }

    return {
      localPart,
      tag: tag === null || tag.length === 0 ? null : tag,
      domain,
      matchKey: `${localPart.toLowerCase()}@${domain}` as EmailAddress,
      routeKey: `${rawLocal.toLowerCase()}@${domain}` as EmailAddress,
      original: address,
    };
  },

  tryParse(input: string): MailboxAddress | null {
    try {
      return MailboxAddress.parse(input);
    } catch {
      return null;
    }
  },
} as const;
