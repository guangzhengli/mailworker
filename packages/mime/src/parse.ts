import type {
  EmailAddress,
  MimeParser,
  ParsedAttachment,
  ParsedInbound,
} from "@mailworker/core";
import { EmailAddress as Address, RfcMessageId, SenderAuth } from "@mailworker/core";
import { htmlToText } from "@mime/to-text";
import type { Attachment, Email, Header, Address as PostalAddress } from "postal-mime";
import PostalMime from "postal-mime";

export class PostalMimeParser implements MimeParser {
  constructor(private readonly options: PostalMimeParserOptions = {}) {}

  async parse(raw: Uint8Array): Promise<ParsedInbound> {
    const email: Email = await PostalMime.parse(raw, {
      // Uniform binary attachments; the alternative shapes force every consumer
      // to branch on the encoding.
      attachmentEncoding: "arraybuffer",
      maxNestingDepth: this.options.maxNestingDepth ?? 32,
    });

    const headers = firstOccurrenceOf(email.headers);
    const fromHeader = renderAddress(email.from);

    return {
      rfcMessageId: RfcMessageId.tryParse(email.messageId ?? ""),
      fromHeader,
      from: mailboxAddress(email.from),
      toHeader: (email.to ?? []).map((entry) => renderAddress(entry)).join(", "),
      to: addressList(email.to),
      cc: addressList(email.cc),
      replyTo: mailboxAddress(email.replyTo?.[0]),
      subject: email.subject ?? "",
      bodyText: emptyToNull(email.text) ?? deriveText(email.html),
      bodyHtml: emptyToNull(email.html),
      inReplyTo: RfcMessageId.tryParse(email.inReplyTo ?? ""),
      references: RfcMessageId.parseReferences(email.references ?? ""),
      auth: SenderAuth.fromHeader(headers["authentication-results"] ?? null),
      sentAt: parseDate(email.date),
      autoSubmitted: headers["auto-submitted"] ?? null,
      listId: headers["list-id"] ?? null,
      listUnsubscribe: headers["list-unsubscribe"] ?? null,
      listUnsubscribePost: headers["list-unsubscribe-post"] ?? null,
      headers,
      attachments: email.attachments.map((attachment) => toAttachment(attachment)),
    };
  }
}

export interface PostalMimeParserOptions {
  /** Guards against deeply nested multipart bombs. */
  readonly maxNestingDepth?: number;
}

function firstOccurrenceOf(headers: readonly Header[]): Record<string, string> {
  const record: Record<string, string> = {};
  for (const header of headers) {
    if (!(header.key in record)) {
      record[header.key] = header.value;
    }
  }
  return record;
}

function renderAddress(address: PostalAddress | undefined): string {
  if (address === undefined) return "";
  if (address.address === undefined) {
    return address.group.map((member) => renderMailbox(member.name, member.address)).join(", ");
  }
  return renderMailbox(address.name, address.address);
}

function renderMailbox(name: string, address: string): string {
  const trimmed = name.trim();
  return trimmed === "" ? address : `"${trimmed.replaceAll('"', "'")}" <${address}>`;
}

function mailboxAddress(address: PostalAddress | undefined): EmailAddress | null {
  if (address === undefined) return null;
  if (address.address === undefined) {
    return address.group[0] === undefined ? null : Address.tryParse(address.group[0].address);
  }
  return Address.tryParse(address.address);
}

function addressList(addresses: readonly PostalAddress[] | undefined): EmailAddress[] {
  const result: EmailAddress[] = [];
  for (const entry of addresses ?? []) {
    if (entry.address === undefined) {
      for (const member of entry.group) {
        const parsed = Address.tryParse(member.address);
        if (parsed !== null) result.push(parsed);
      }
    } else {
      const parsed = Address.tryParse(entry.address);
      if (parsed !== null) result.push(parsed);
    }
  }
  return result;
}

function toAttachment(attachment: Attachment): ParsedAttachment {
  return {
    filename: attachment.filename,
    mime: attachment.mimeType,
    contentId: normalizeContentId(attachment.contentId),
    // `related` marks a part referenced from the HTML body (an inline image).
    // Treat either signal as inline so a logo does not show up as a download.
    inline: attachment.disposition === "inline" || attachment.related === true,
    content: toBytes(attachment.content),
  };
}

/** Content-IDs arrive bracketed (`<abc@x>`); `cid:` URLs reference them without. */
function normalizeContentId(contentId: string | undefined): string | null {
  if (contentId === undefined) return null;
  const stripped = contentId.trim().replace(/^</, "").replace(/>$/, "");
  return stripped === "" ? null : stripped;
}

function toBytes(content: ArrayBuffer | Uint8Array | string): Uint8Array {
  if (typeof content === "string") return new TextEncoder().encode(content);
  if (content instanceof Uint8Array) return content;
  return new Uint8Array(content);
}

function emptyToNull(value: string | undefined): string | null {
  return value === undefined || value === "" ? null : value;
}

function parseDate(value: string | undefined): Date | null {
  if (value === undefined) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function deriveText(html: string | undefined): string | null {
  if (html === undefined || html.trim() === "") return null;
  return emptyToNull(htmlToText(html));
}
