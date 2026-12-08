import { readFileSync } from "node:fs";
import { readTextBody } from "@cli/body";
import type { Client } from "@cli/client";
import { usage } from "@cli/errors";
import {
  deliveryDetail,
  deliveryLine,
  diagnosticsReport,
  emit,
  type OutputOptions,
} from "@cli/output";
import type {
  DeliveryDto,
  DeliveryTimelineDto,
  DiagnosticsDto,
  ResolveIssuesResponse,
  SendResponse,
} from "@mailworker/contract";
import { ExitCode } from "@mailworker/contract";
import { Command } from "commander";

interface SendOptions extends OutputOptions {
  from: string;
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  text?: string;
  html?: string;
  bodyFile?: string;
  replyTo?: string;
  inReplyTo?: string;
  idempotencyKey?: string;
  attach?: string[];
  inline?: string[];
  metadata?: string[];
  automated?: boolean;
  dryRun?: boolean;
}

export function sendCommand(client: () => Client): Command {
  return new Command("send")
    .description("Send a message from one of your inboxes")
    .requiredOption("--from <address>", "an inbox you own")
    .requiredOption("--to <address...>", "one or more recipients")
    .requiredOption("--subject <text>")
    .option("--cc <address...>")
    .option("--bcc <address...>")
    .option("--text <body>", "plain text body")
    .option("--html <body>", "HTML body")
    .option("--body-file <path>", "read the body from a file, or - for stdin")
    .option("--reply-to <address>")
    .option("--in-reply-to <id>", "continue a thread, by our message ULID")
    .option("--idempotency-key <key>", "repeat submissions return the original send")
    .option("--attach <path...>", "attach a file")
    .option("--inline <cid=path...>", "attach a file referenced from the HTML as cid:<cid>")
    .option("--metadata <key=value...>", "pairs echoed on the delivery and its webhooks")
    .option("--interactive", "declare this as human-initiated, not automated")
    .option("--dry-run", "print what would be sent and stop")
    .option("--json", "print the outcome as JSON")
    .action(async (options: SendOptions & { interactive?: boolean }) => {
      const body = options.bodyFile === undefined ? undefined : readTextBody(options.bodyFile);
      const attachments = [
        ...(options.attach ?? []).map((path) => readAttachment(path, null)),
        ...(options.inline ?? []).map((pair) => {
          const [cid, ...rest] = pair.split("=");
          if (cid === undefined || rest.length === 0) {
            throw usage(`--inline wants cid=path, got "${pair}".`);
          }
          return readAttachment(rest.join("="), cid);
        }),
      ];

      const request = {
        from: options.from,
        to: options.to,
        subject: options.subject,
        ...(options.cc === undefined ? {} : { cc: options.cc }),
        ...(options.bcc === undefined ? {} : { bcc: options.bcc }),
        ...(options.text === undefined ? {} : { text: options.text }),
        ...(options.html === undefined ? {} : { html: options.html }),
        ...(body === undefined ? {} : { text: body }),
        ...(options.replyTo === undefined ? {} : { replyTo: options.replyTo }),
        ...(options.inReplyTo === undefined ? {} : { inReplyTo: options.inReplyTo }),
        ...(options.idempotencyKey === undefined
          ? {}
          : { idempotencyKey: options.idempotencyKey }),
        ...(attachments.length === 0 ? {} : { attachments }),
        ...(options.metadata === undefined ? {} : { metadata: parsePairs(options.metadata) }),
        automated: options.interactive !== true,
      };

      if (options.dryRun === true) {
        const preview = {
          ...request,
          ...(attachments.length === 0
            ? {}
            : {
                attachments: attachments.map((one) => ({
                  filename: one.filename,
                  type: one.type,
                  bytes: Math.floor((one.content.length * 3) / 4),
                  ...(one.contentId === undefined ? {} : { contentId: one.contentId }),
                })),
              }),
        };
        emit(preview, options, () => `${JSON.stringify(preview, null, 2)}\n`);
        return;
      }

      const result = await client().post<SendResponse>("/v1/send", request);
      emit(result, options, () => {
        const held = result.outcome === "pending_approval";
        return held
          ? `${result.delivery.id}  pending_approval  (needs \`mailworker approve ${result.delivery.id}\`)\n`
          : `${result.delivery.id}  ${result.outcome}\n`;
      });
    });
}

export function statusCommand(client: () => Client): Command {
  return new Command("status")
    .argument("<id>")
    .description("The delivery timeline for one send")
    .option("--json", "print the timeline as JSON")
    .action(async (id: string, options: OutputOptions) => {
      const timeline = await client().get<DeliveryTimelineDto>(`/v1/send/${id}`);
      emit(timeline, options, () => deliveryDetail(timeline));

      if (["bounced", "failed", "rejected", "complained"].includes(timeline.delivery.status)) {
        process.exitCode = ExitCode.REJECTED;
      }
    });
}

export function approveCommand(client: () => Client): Command {
  return new Command("approve")
    .argument("<id>")
    .description("Release a send that a policy gate held for a human")
    .option("--json")
    .action(async (id: string, options: OutputOptions) => {
      const delivery = await client().post<DeliveryDto>(`/v1/send/${id}/approve`);
      emit(delivery, options, () => deliveryLine(delivery));
    });
}

export function rejectCommand(client: () => Client): Command {
  return new Command("reject")
    .argument("<id>")
    .description("Decline a send that is awaiting human approval")
    .option("--reason <text>", "audit reason for declining the send")
    .option("--json")
    .action(async (id: string, options: OutputOptions & { reason?: string }) => {
      const delivery = await client().post<DeliveryDto>(`/v1/send/${id}/reject`, {
        ...(options.reason === undefined ? {} : { reason: options.reason }),
      });
      emit(delivery, options, () => deliveryLine(delivery));
    });
}

export function issuesCommand(client: () => Client): Command {
  return new Command("issues")
    .description("List failed, bounced, rejected or complained sends nobody has resolved")
    .option("--resolved", "list the ones already resolved instead")
    .option("--limit <n>", "how many to return")
    .option("--json")
    .action(async (options: OutputOptions & { resolved?: boolean; limit?: string }) => {
      const page = await client().get<{ items: DeliveryDto[]; cursor: string | null }>(
        "/v1/send",
        {
          issue: options.resolved === true ? "resolved" : "open",
          ...(options.limit === undefined ? {} : { limit: options.limit }),
        },
      );
      emit(page, options, () => page.items.map(deliveryLine).join(""));
    });
}

export function resolveCommand(client: () => Client): Command {
  return new Command("resolve")
    .argument("[ids...]")
    .description("Mark sends as handled so they stop counting as open issues")
    .option("--all", "resolve every open issue")
    .option("--before <iso-time>", "with --all, only issues from before this moment")
    .option("--json")
    .action(
      async (ids: string[], options: OutputOptions & { all?: boolean; before?: string }) => {
        if (options.all === true) {
          if (ids.length > 0) throw usage("Pass delivery ids or --all, not both.");
          const result = await client().post<ResolveIssuesResponse>("/v1/send/resolve", {
            ...(options.before === undefined ? {} : { before: options.before }),
          });
          emit(result, options, () => `Resolved ${result.resolved}\n`);
          return;
        }
        if (options.before !== undefined) throw usage("--before only applies with --all.");
        if (ids.length === 0) throw usage("Pass at least one delivery id, or --all.");
        const resolved: DeliveryDto[] = [];
        for (const id of ids) {
          resolved.push(await client().post<DeliveryDto>(`/v1/send/${id}/resolve`));
        }
        emit(resolved, options, () => resolved.map(deliveryLine).join(""));
      },
    );
}

export function reopenCommand(client: () => Client): Command {
  return new Command("reopen")
    .argument("<id>")
    .description("Count a resolved send as an open issue again")
    .option("--json")
    .action(async (id: string, options: OutputOptions) => {
      const delivery = await client().post<DeliveryDto>(`/v1/send/${id}/reopen`);
      emit(delivery, options, () => deliveryLine(delivery));
    });
}

export function doctorCommand(client: () => Client): Command {
  return new Command("doctor")
    .description("Check DNS, sending status and bindings")
    .option("--json", "print the full report as JSON")
    .action(async (options: OutputOptions) => {
      const report = await client().get<DiagnosticsDto>("/v1/diagnostics");
      emit(report, options, () => diagnosticsReport(report));

      const failed =
        report.domains.some((domain) => domain.status === "fail") ||
        !report.deployment.dispatchQueueConfigured;
      if (failed) process.exitCode = ExitCode.ERROR;
    });
}

interface AttachmentInput {
  filename: string;
  type: string;
  content: string;
  contentId?: string;
}

function readAttachment(path: string, contentId: string | null): AttachmentInput {
  let bytes: Buffer;
  try {
    bytes = readFileSync(path);
  } catch {
    throw usage(`Cannot read attachment "${path}".`);
  }
  const filename = path.split("/").pop() ?? path;
  return {
    filename,
    type: mimeOf(filename),
    content: bytes.toString("base64"),
    ...(contentId === null ? {} : { contentId }),
  };
}

const MIME_BY_EXTENSION: Readonly<Record<string, string>> = {
  csv: "text/csv",
  gif: "image/gif",
  html: "text/html",
  ics: "text/calendar",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  json: "application/json",
  md: "text/markdown",
  pdf: "application/pdf",
  png: "image/png",
  svg: "image/svg+xml",
  txt: "text/plain",
  webp: "image/webp",
  xml: "application/xml",
  zip: "application/zip",
};

function mimeOf(filename: string): string {
  const extension = filename.includes(".") ? filename.split(".").pop() : undefined;
  return MIME_BY_EXTENSION[(extension ?? "").toLowerCase()] ?? "application/octet-stream";
}

/** `key=value` repeated, for `--metadata`. Values may contain `=`; keys may not. */
function parsePairs(pairs: readonly string[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of pairs) {
    const index = pair.indexOf("=");
    if (index <= 0) throw usage(`--metadata wants key=value, got "${pair}".`);
    out[pair.slice(0, index)] = pair.slice(index + 1);
  }
  return out;
}
