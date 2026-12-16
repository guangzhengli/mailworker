import { createHash } from "node:crypto";
import { open } from "node:fs/promises";
import type { Client } from "@cli/client";
import { usage } from "@cli/errors";
import { Command } from "commander";

const MAX_BYTES = 25 * 1024 * 1024;
type Entry = { start: number; end: number; timestamp: number };
type Options = {
  inbox?: string;
  folder: string;
  execute?: boolean;
  dryRun?: boolean;
  unread?: boolean;
  starred?: boolean;
  mboxrd?: boolean;
  verify?: boolean;
};

async function indexMbox(file: Awaited<ReturnType<typeof open>>): Promise<Entry[]> {
  const index: Entry[] = [];
  let offset = 0;
  let tail = Buffer.alloc(0);
  for await (const chunk of file.createReadStream({ autoClose: false, start: 0 })) {
    const bytes = Buffer.concat([tail, chunk]);
    let start = 0;
    for (;;) {
      const end = bytes.indexOf(10, start);
      if (end < 0) break;
      if (bytes[start] === 70 && bytes.toString("latin1", start, start + 5) === "From ") {
        const line = bytes.toString("latin1", start, end).trimEnd();
        const date = /^From \S+ ((?:Sun|Mon|Tue|Wed|Thu|Fri|Sat),? .+)$/i.exec(line)?.[1];
        if (date) {
          const timestamp = Date.parse(date);
          if (!Number.isFinite(timestamp) || timestamp < 0 || timestamp > Date.now())
            throw usage(`Invalid envelope date at byte ${offset}`);
          const previous = index.at(-1);
          if (previous) previous.end = offset;
          index.push({ start: offset + end - start + 1, end: 0, timestamp });
        }
      }
      if (!index.length) throw usage("Expected an MBOX envelope at byte 0.");
      offset += end - start + 1;
      start = end + 1;
    }
    tail = bytes.subarray(start);
    if (tail.length > MAX_BYTES) throw usage("Oversize line in MBOX.");
  }
  const last = index.at(-1);
  if (!last) throw usage("No MBOX envelopes found.");
  last.end = offset + tail.length;
  return index.sort((a, b) => a.timestamp - b.timestamp || a.start - b.start);
}

export async function importMbox(path: string, opts: Options, client: () => Client) {
  if (opts.execute && (!opts.inbox || opts.dryRun))
    throw usage("Execution requires --inbox without --dry-run.");
  if (!["inbox", "sent", "archive", "trash", "spam", "drafts"].includes(opts.folder))
    throw usage("Invalid folder.");
  const file = await open(path, "r");
  try {
    const before = await file.stat();
    const entries = before.size === 0 ? [] : await indexMbox(file);
    const api = opts.execute ? client() : null;
    const report = {
      total: entries.length,
      bytes: before.size,
      stored: 0,
      duplicates: 0,
      first: entries[0]?.timestamp,
      last: entries.at(-1)?.timestamp,
    };
    const read = async (entry: Entry) => {
      const size = entry.end - entry.start;
      if (size <= 0 || size > MAX_BYTES + 2)
        throw usage(`Invalid message size at byte ${entry.start}`);
      const buf = Buffer.alloc(size);
      let pos = 0;
      while (pos < size) {
        const { bytesRead } = await file.read(buf, pos, size - pos, entry.start + pos);
        if (!bytesRead) throw usage("MBOX changed during import.");
        pos += bytesRead;
      }
      let raw = buf.toString("latin1").replace(/(\r?\n)\r?\n$/, "$1");
      if (
        !/^[\x21-\x39\x3b-\x7e]+:/.test(raw) ||
        !/\r?\n\r?\n/.test(raw) ||
        raw.length > MAX_BYTES
      )
        throw usage(`Invalid MIME at byte ${entry.start}`);
      if (opts.mboxrd) raw = raw.replace(/^>(>*From )/gm, "$1");
      return Buffer.from(raw, "latin1");
    };
    for (const entry of entries) await read(entry);
    if (!api) return report;
    for (const entry of entries) {
      const raw = await read(entry);
      const flags = raw.toString("latin1").split(/\r?\n\r?\n/, 1)[0] ?? "";
      const status = /^Status:\s*([A-Z]+)/im.exec(flags)?.[1];
      const result = await api.postRaw<{ outcome: string; id: string }>(
        "/v1/ingest/history",
        raw,
        {
          inbox: opts.inbox,
          folder: opts.folder,
          timestamp: entry.timestamp,
          seen:
            opts.folder === "sent" ||
            (!opts.unread && (status === undefined || status.includes("R"))),
          starred: !!opts.starred || /^X-Status:[ \t]*[A-Z]*F/m.test(flags),
        },
        { timeoutMs: 90000 },
      );
      if (result.outcome === "duplicate") report.duplicates++;
      else if (result.outcome === "stored") report.stored++;
      else throw usage("Unrecognized import result.");
      if (opts.verify) {
        if (!/^[0-9A-Z]{26}$/.test(result.id)) throw usage("Missing message identifier.");
        const original = await api.bytes(`/v1/messages/${result.id}/raw`, { timeoutMs: 90000 });
        if (!raw.equals(original))
          throw usage(`Raw verification failed at byte ${entry.start}`);
      }
      process.stdout.write(
        `${JSON.stringify({ offset: entry.start, sha256: createHash("sha256").update(raw).digest("hex"), ...result })}\n`,
      );
    }
    return report;
  } finally {
    await file.close();
  }
}

export function importCommand(client: () => Client): Command {
  const command = new Command("import").description(
    "Import historical messages without sending mail or notifications",
  );
  command
    .command("inspect <file>")
    .description("Check MBOX envelopes, timestamps and message sizes offline")
    .action(async (file: string) => {
      console.log(JSON.stringify(await importMbox(file, { folder: "inbox" }, client)));
    });
  command
    .command("mbox <file>")
    .description("Preview an MBOX or import into a permanent inbox as an administrator")
    .requiredOption("--inbox <address>")
    .requiredOption(
      "--folder <folder>",
      "inbox, sent, archive, spam, trash or drafts (last three archived)",
    )
    .option("--unread", "mark received mail unread")
    .option("--starred", "flag imported messages")
    .option("--verify", "Read back the raw MIME after each upload and compare bytes")
    .option("--mboxrd", "unescape mboxrd From lines")
    .option("--dry-run", "validate locally (default)")
    .option("--execute", "upload mail; rerun to resume by Message-ID and content")
    .action(async (file: string, opts: Options) => {
      console.log(JSON.stringify(await importMbox(file, opts, client)));
    });
  return command;
}
