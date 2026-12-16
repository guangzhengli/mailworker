import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { importMbox } from "@cli/mbox";
import { expect, it, vi } from "vitest";

it("indexes newest-first archives offline and validates the entire input before writing", async () => {
  const dir = await mkdtemp(join(tmpdir(), "mbox-"));
  try {
    const file = join(dir, "archive.mbox");
    const msg = (day: string) =>
      `From example@example.org Mon, ${day} Aug 2020 00:00:00 +0000\r\nFrom: example@example.org\r\nSubject: sample\r\n\r\nFrom here\n>From there\n${"x".repeat(70000)}\r\n\r\n`;
    const client = vi.fn(() => {
      throw Error("unexpected network access");
    });
    await writeFile(file, msg("10") + msg("03"));
    const report = await importMbox(file, { folder: "inbox" }, client);
    expect(report.total).toBe(2);
    expect(report.first).toBe(Date.UTC(2020, 7, 3));
    expect(client).not.toHaveBeenCalled();
    await writeFile(file, msg("10") + "From sender Mon, 03 Aug 2020 00:00:00 +0000\ninvalid\n");
    await expect(importMbox(file, { folder: "inbox" }, client)).rejects.toThrow("Invalid MIME");
  } finally {
    await rm(dir, { recursive: true });
  }
});
