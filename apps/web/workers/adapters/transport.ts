import type { Caller, DispatchRequest, DispatchResult, MailTransport } from "@mailworker/core";

export class CloudflareTransport implements MailTransport {
  constructor(private readonly binding: SendEmail) {}

  async dispatch(_ctx: Caller, message: DispatchRequest): Promise<DispatchResult> {
    const recipients = [...message.to, ...message.cc, ...message.bcc];

    try {
      const result = await this.binding.send({
        from:
          message.fromName === null
            ? message.from
            : { name: message.fromName, email: message.from },
        ...destinationsOf(message),
        subject: message.subject,
        ...(message.replyTo === null ? {} : { replyTo: message.replyTo }),
        ...(message.text === null ? {} : { text: message.text }),
        ...(message.html === null ? {} : { html: message.html }),
        headers: {
          ...message.headers,
          "X-Mailworker-Message-ID": `<${message.messageId}>`,
          ...(message.inReplyTo === null ? {} : { "In-Reply-To": `<${message.inReplyTo}>` }),
          References: [...message.references, message.messageId]
            .map((id) => `<${id}>`)
            .join(" "),
        },
        ...(message.attachments.length === 0
          ? {}
          : {
              attachments: message.attachments.map((attachment) =>
                attachment.inline && attachment.contentId !== null
                  ? {
                      disposition: "inline" as const,
                      contentId: attachment.contentId,
                      filename: attachment.filename,
                      type: attachment.mime,
                      content: toArrayBuffer(attachment.content),
                    }
                  : {
                      disposition: "attachment" as const,
                      filename: attachment.filename,
                      type: attachment.mime,
                      content: toArrayBuffer(attachment.content),
                    },
              ),
            }),
      });

      return {
        ok: true,
        providerMessageId: result.messageId,
        accepted: [],
        queued: recipients,
        rejected: [],
      };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      const verdict = classifyFailure(error, reason);
      if (verdict.decidedBy === "prose") {
        console.warn(
          `[transport] retryable=${verdict.retryable} decided by wording, no status code found: ${reason}`,
        );
      }
      return { ok: false, error: reason, retryable: verdict.retryable };
    }
  }
}

function destinationsOf(message: DispatchRequest): EmailDestinations {
  const to = [...message.to];
  const cc = [...message.cc];
  const bcc = [...message.bcc];

  if (to.length > 0) {
    return { to, ...(cc.length > 0 ? { cc } : {}), ...(bcc.length > 0 ? { bcc } : {}) };
  }
  if (cc.length > 0) return { cc, ...(bcc.length > 0 ? { bcc } : {}) };
  return { bcc };
}

interface RetryVerdict {
  readonly retryable: boolean;
  readonly decidedBy: "binding" | "smtp" | "http" | "prose";
}

export function classifyFailure(error: unknown, reason: string): RetryVerdict {
  const bindingCode = errorCode(error);
  if (bindingCode !== null) {
    const retryable = BINDING_ERROR_RETRYABLE[bindingCode];
    if (retryable !== undefined) return { retryable, decidedBy: "binding" };
  }

  const smtp = statusField(error, ["smtpCode", "smtp_code"]);
  if (smtp !== null) return { retryable: smtp < 500, decidedBy: "smtp" };

  const http = statusField(error, ["status", "statusCode"]);
  if (http !== null) return { retryable: RETRYABLE_HTTP.has(http), decidedBy: "http" };

  return { retryable: TRANSIENT_WORDING.test(reason), decidedBy: "prose" };
}

const BINDING_ERROR_RETRYABLE: Readonly<Record<string, boolean>> = {
  E_VALIDATION_ERROR: false,
  E_FIELD_MISSING: false,
  E_TOO_MANY_RECIPIENTS: false,
  E_SENDER_NOT_VERIFIED: false,
  E_RECIPIENT_NOT_ALLOWED: false,
  E_RECIPIENT_SUPPRESSED: false,
  E_SENDER_DOMAIN_NOT_AVAILABLE: false,
  E_CONTENT_TOO_LARGE: false,
  E_RATE_LIMIT_EXCEEDED: true,
  E_DAILY_LIMIT_EXCEEDED: false,
  E_DELIVERY_FAILED: true,
  E_INTERNAL_SERVER_ERROR: true,
  E_HEADER_NOT_ALLOWED: false,
  E_HEADER_USE_API_FIELD: false,
  E_HEADER_VALUE_INVALID: false,
  E_HEADER_VALUE_TOO_LONG: false,
  E_HEADER_NAME_INVALID: false,
  E_HEADERS_TOO_LARGE: false,
  E_HEADERS_TOO_MANY: false,
};

function errorCode(error: unknown): string | null {
  if (typeof error !== "object" || error === null) return null;
  const value = (error as Record<string, unknown>)["code"];
  return typeof value === "string" ? value : null;
}

function statusField(error: unknown, keys: readonly string[]): number | null {
  if (typeof error !== "object" || error === null) return null;
  const source = error as Record<string, unknown>;
  for (const key of keys) {
    const value = source[key];
    const numeric =
      typeof value === "number"
        ? value
        : typeof value === "string" && /^\d{3}$/.test(value)
          ? Number(value)
          : null;
    if (numeric !== null && numeric >= 100 && numeric <= 599) return numeric;
  }
  return null;
}

const RETRYABLE_HTTP: ReadonlySet<number> = new Set([408, 429, 500, 502, 503, 504]);

/** The last resort. See `classifyFailure` for why this is not the first one. */
const TRANSIENT_WORDING =
  /\b(rate|throttl|timeout|timed out|temporar|unavailable|try again|too many)\b/i;

function toArrayBuffer(content: Uint8Array): ArrayBuffer {
  return content.buffer.slice(
    content.byteOffset,
    content.byteOffset + content.byteLength,
  ) as ArrayBuffer;
}

export class UnconfiguredTransport implements MailTransport {
  async dispatch(_ctx: Caller, _message: DispatchRequest): Promise<DispatchResult> {
    return {
      ok: false,
      error:
        "This deployment has no sending binding configured. Sending needs Workers Paid " +
        "and a verified domain — run `mailworker doctor` to see what is missing.",
      retryable: false,
    };
  }
}
