import { UsageError } from "@cli/errors";
import type {
  DeliveryDto,
  DeliveryTimelineDto,
  DiagnosticsDto,
  InboxDto,
  MessageDto,
  MessageSummaryDto,
} from "@mailworker/contract";

export interface OutputOptions {
  readonly json?: boolean;
  readonly jsonl?: boolean;
}

export function emit(value: unknown, options: OutputOptions, human: () => string): void {
  validateOutputOptions(options);
  process.stdout.write(options.json === true ? `${JSON.stringify(value, null, 2)}\n` : human());
}

/** One compact JSON value per line, suitable for streaming parsers. */
export function emitJsonLines(
  values: readonly unknown[],
  options: OutputOptions,
  human: () => string,
): void {
  validateOutputOptions(options);
  if (options.jsonl === true) {
    process.stdout.write(values.map((value) => JSON.stringify(value)).join("\n"));
    if (values.length > 0) process.stdout.write("\n");
    return;
  }
  emit(values, options, human);
}

export function validateOutputOptions(options: OutputOptions): void {
  if (options.json === true && options.jsonl === true) {
    throw new UsageError("--json and --jsonl cannot be combined.");
  }
}

export function inboxLine(inbox: InboxDto): string {
  const expiry =
    inbox.expiresAt === null ? "persistent" : `expires ${relative(inbox.expiresAt)}`;
  return `${inbox.id}  ${inbox.address}  ${expiry}\n`;
}

export function inboxTable(inboxes: readonly InboxDto[]): string {
  if (inboxes.length === 0) return "No inboxes.\n";
  return inboxes.map(inboxLine).join("");
}

export function messageTable(messages: readonly MessageSummaryDto[]): string {
  if (messages.length === 0) return "No messages.\n";
  return messages
    .map((m) => {
      const unread = m.seen ? " " : "*";
      const flag = m.provenance.trusted ? " " : "?";
      return `${unread}${flag} ${m.id}  ${pad(m.from ?? m.fromHeader, 28)}  ${m.subject}\n`;
    })
    .join("");
}

export function messageLine(message: MessageDto | MessageSummaryDto): string {
  const flag = message.provenance.trusted ? " " : "?";
  return `${flag} ${message.id}  ${pad(message.from ?? message.fromHeader, 28)}  ${message.subject}\n`;
}

export function messageDetail(message: MessageDto): string {
  const lines = [
    `From:    ${message.fromHeader}`,
    `To:      ${message.toHeader}`,
    `Subject: ${message.subject}`,
    `Date:    ${message.receivedAt}`,
    `Id:      ${message.id}`,
    `Thread:  ${message.threadId}`,
  ];

  if (!message.provenance.trusted) {
    lines.push(`Warning: unauthenticated sender (${message.provenance.reasons.join(", ")})`);
  }

  lines.push("", message.bodyText ?? "(no text body)");
  if (message.attachments.length > 0) {
    lines.push(
      "",
      ...message.attachments.map(
        (a) => `Attachment: ${a.id}  ${a.filename ?? "(unnamed)"}  ${a.size}B`,
      ),
    );
  }
  return `${lines.join("\n")}\n`;
}

export function deliveryLine(delivery: DeliveryDto): string {
  return `${delivery.id}  ${pad(delivery.status, 18)}  ${delivery.recipients.join(", ")}\n`;
}

export function deliveryDetail(timeline: DeliveryTimelineDto): string {
  const { delivery, events } = timeline;
  const lines = [
    `Id:         ${delivery.id}`,
    `Status:     ${delivery.status}`,
    `Recipients: ${delivery.recipients.join(", ")}`,
    `Attempts:   ${delivery.attempts}`,
  ];
  if (delivery.providerMessageId !== null)
    lines.push(`Provider:   ${delivery.providerMessageId}`);
  if (delivery.rejectReason !== null) lines.push(`Rejected:   ${delivery.rejectReason}`);
  if (delivery.lastError !== null) lines.push(`Error:      ${delivery.lastError}`);
  if (delivery.resolvedAt !== null) {
    lines.push(`Resolved:   ${delivery.resolvedAt} by ${delivery.resolvedBy ?? "unknown"}`);
  }
  if (delivery.approvedBy !== null) {
    lines.push(`Approved:   ${delivery.approvedBy} at ${delivery.approvedAt}`);
  }

  lines.push("", "Timeline:");
  if (events.length === 0) {
    // Not an error, and worth saying so. At send time nothing has happened yet;
    // the provider reports back over the following minutes to days.
    lines.push("  (nothing from the provider yet)");
  } else {
    for (const event of events) {
      const smtp = event.smtpResponse === null ? "" : ` — ${event.smtpResponse}`;
      lines.push(
        `  ${event.occurredAt}  ${pad(event.type, 12)} ${event.recipient ?? ""}${smtp}`,
      );
    }
  }
  return `${lines.join("\n")}\n`;
}

export function diagnosticsReport(report: DiagnosticsDto): string {
  const mark: Record<string, string> = {
    pass: "ok  ",
    warn: "warn",
    fail: "FAIL",
    unknown: "?   ",
  };
  const lines: string[] = [];

  for (const domain of report.domains) {
    lines.push(`${domain.domain}  [${domain.status}]`);
    const order = ["fail", "warn", "unknown", "pass"];
    const sorted = [...domain.checks].sort(
      (a, b) => order.indexOf(a.status) - order.indexOf(b.status),
    );
    for (const check of sorted) {
      lines.push(`  ${mark[check.status]}  ${pad(check.name, 10)} ${check.detail}`);
      if (check.fix !== undefined && check.status !== "pass")
        lines.push(`        → ${check.fix}`);
    }
    lines.push("");
  }

  if (report.domains.length === 0) {
    lines.push("No domains configured. Run `mailworker deploy` first.", "");
  }

  lines.push("Deployment:");
  lines.push(
    `  ${report.deployment.sendingConfigured ? "ok  " : "warn"}  send binding${
      report.deployment.sendingConfigured
        ? ""
        : " absent — this deployment can receive but not send"
    }`,
  );
  lines.push(
    `  ${report.deployment.dispatchQueueConfigured ? "ok  " : "FAIL"}  dispatch queue${
      report.deployment.dispatchQueueConfigured ? "" : " absent — sends will be refused"
    }`,
  );
  return `${lines.join("\n")}\n`;
}

function isWide(code: number): boolean {
  return (
    (code >= 0x1100 && code <= 0x115f) || // Hangul Jamo
    (code >= 0x2e80 && code <= 0x303e) || // CJK radicals, punctuation
    (code >= 0x3041 && code <= 0x33ff) || // kana, Hangul compat, CJK compat
    (code >= 0x3400 && code <= 0x4dbf) || // CJK extension A
    (code >= 0x4e00 && code <= 0x9fff) || // CJK unified ideographs
    (code >= 0xa000 && code <= 0xa4cf) || // Yi
    (code >= 0xac00 && code <= 0xd7a3) || // Hangul syllables
    (code >= 0xf900 && code <= 0xfaff) || // CJK compatibility ideographs
    (code >= 0xfe30 && code <= 0xfe4f) || // CJK compatibility forms
    (code >= 0xff00 && code <= 0xff60) || // full-width forms
    (code >= 0xffe0 && code <= 0xffe6) ||
    (code >= 0x1f300 && code <= 0x1f64f) || // emoji
    (code >= 0x1f900 && code <= 0x1f9ff) ||
    (code >= 0x20000 && code <= 0x3fffd) // CJK extensions B and beyond
  );
}

function pad(value: string, width: number): string {
  let taken = 0;
  let kept = "";

  for (const char of value) {
    const next = taken + (isWide(char.codePointAt(0) ?? 0) ? 2 : 1);
    // One cell is reserved for the ellipsis, so a truncated value still ends
    // exactly on the column boundary rather than one past it.
    if (next > width - 1) {
      return `${kept}…${" ".repeat(width - taken - 1)}`;
    }
    taken = next;
    kept += char;
  }

  return value + " ".repeat(width - taken);
}

function relative(iso: string): string {
  const ms = new Date(iso).getTime() - Date.now();
  if (ms <= 0) return "expired";
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `in ${minutes}m`;
  const hours = Math.round(minutes / 60);
  return hours < 48 ? `in ${hours}h` : `in ${Math.round(hours / 24)}d`;
}
