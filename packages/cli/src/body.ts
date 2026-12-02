import { readFileSync } from "node:fs";
import type { Client } from "@cli/client";
import { UsageError } from "@cli/errors";
import type { OutputOptions } from "@cli/output";
import type { MessageDto } from "@mailworker/contract";
import { ExitCode } from "@mailworker/contract";

export type BodyFormat = "text" | "html" | "raw";

export interface BodyOptions extends OutputOptions {
  readonly text?: boolean;
  readonly html?: boolean;
  readonly raw?: boolean;
}

export function bodyFormatOf(options: BodyOptions): BodyFormat | null {
  const asked = (["text", "html", "raw"] as const).filter((key) => options[key] === true);
  if (asked.length > 1) {
    throw new UsageError(`--${asked[0]} and --${asked[1]} cannot be combined.`);
  }
  if (asked.length === 1 && options.json === true) {
    throw new UsageError(`--${asked[0]} and --json cannot be combined.`);
  }
  return asked[0] ?? null;
}

export async function writeBody(
  client: Client,
  message: MessageDto,
  format: BodyFormat,
): Promise<boolean> {
  if (format === "raw") {
    process.stdout.write(await client.bytes(`/v1/messages/${message.id}/raw`));
    return true;
  }

  const body = format === "text" ? message.bodyText : message.bodyHtml;
  if (body === null) {
    process.stderr.write(
      format === "text"
        ? `Message ${message.id} has no text body. Try --raw.\n`
        : `Message ${message.id} has no HTML body. Try --text, or --raw for the original bytes.\n`,
    );
    process.exitCode = ExitCode.ERROR;
    return false;
  }

  // A trailing newline only when the body does not already end in one, so
  // `$(...)` sees the body and nothing appended to it.
  process.stdout.write(body.endsWith("\n") ? body : `${body}\n`);
  return true;
}

export function readTextBody(path: string): string {
  return path === "-" ? readFileSync(0, "utf8") : readFileSync(path, "utf8");
}
