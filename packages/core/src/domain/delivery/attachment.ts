import { SENDING_LIMITS } from "@core/domain/delivery/sending-limits";
import { DomainError, invalidArgument } from "@core/domain/errors";

export interface AttachmentSpec {
  readonly filename: string;
  readonly mime: string;
  /** Base64. `Attachment.decode` is the only thing that should undo this. */
  readonly content: string;
  readonly inline: boolean;
  readonly contentId: string | null;
}

export const Attachment = {
  byteLength(base64: string): number {
    const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
    return Math.floor((base64.length * 3) / 4) - padding;
  },

  totalBytes(attachments: readonly AttachmentSpec[]): number {
    return attachments.reduce((sum, one) => sum + Attachment.byteLength(one.content), 0);
  },

  decode(spec: AttachmentSpec): Uint8Array {
    const binary = atob(spec.content);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  },

  enforceMessageSize(input: {
    readonly text: string | null;
    readonly html: string | null;
    readonly attachments: readonly AttachmentSpec[];
  }): void {
    if (input.attachments.length > SENDING_LIMITS.MAX_ATTACHMENTS) {
      throw invalidArgument(
        `Too many attachments: ${input.attachments.length} ` +
          `(max ${SENDING_LIMITS.MAX_ATTACHMENTS}).`,
        { count: input.attachments.length, max: SENDING_LIMITS.MAX_ATTACHMENTS },
      );
    }

    const bodyBytes =
      utf8Length(input.text ?? "") + utf8Length(input.html ?? "") + ENVELOPE_OVERHEAD_BYTES;
    // The base64 length itself, since that is what goes on the wire.
    const attachmentBytes = input.attachments.reduce((sum, one) => sum + one.content.length, 0);
    const total = bodyBytes + attachmentBytes;

    if (total > SENDING_LIMITS.MAX_MESSAGE_BYTES) {
      throw new DomainError(
        "message_too_large",
        `Message is ${Math.round(total / 1024)} KiB encoded, over the ` +
          `${SENDING_LIMITS.MAX_MESSAGE_BYTES / (1024 * 1024)} MiB limit.`,
        { bytes: total, max: SENDING_LIMITS.MAX_MESSAGE_BYTES },
      );
    }
  },

  /** Validate caller-supplied headers before they reach R2, MIME, or provider. */
  validateHeaders(headers: Readonly<Record<string, string>>): void {
    let totalBytes = 0;
    for (const [name, value] of Object.entries(headers)) {
      if (!/^[A-Za-z0-9-]+$/.test(name) || name.length === 0) {
        throw invalidArgument(`Invalid custom header name: ${name || "(empty)"}.`);
      }
      if (/\r|\n/.test(value)) {
        throw invalidArgument(`Custom header ${name} contains a line break.`);
      }
      if (isManagedHeader(name)) {
        throw invalidArgument(`Custom header ${name} is managed by Mailworker.`, {
          header: name,
        });
      }
      const nameBytes = utf8Length(name);
      const valueBytes = utf8Length(value);
      if (nameBytes > 100 || valueBytes > 2_048) {
        throw invalidArgument(`Custom header ${name} exceeds its size limit.`, {
          header: name,
          nameBytes,
          valueBytes,
        });
      }
      totalBytes += nameBytes + valueBytes + 4;
    }
    if (totalBytes > SENDING_LIMITS.MAX_HEADER_BYTES) {
      throw invalidArgument("Custom headers exceed the 16 KiB combined limit.", {
        bytes: totalBytes,
        max: SENDING_LIMITS.MAX_HEADER_BYTES,
      });
    }
  },
} as const;

const ENVELOPE_OVERHEAD_BYTES = 4 * 1024;

function utf8Length(value: string): number {
  return new TextEncoder().encode(value).length;
}

function isManagedHeader(name: string): boolean {
  const normalized = name.toLowerCase();
  return (
    [
      "from",
      "to",
      "cc",
      "bcc",
      "reply-to",
      "subject",
      "message-id",
      "in-reply-to",
      "references",
      "date",
      "auto-submitted",
    ].includes(normalized) || normalized.startsWith("content-")
  );
}
