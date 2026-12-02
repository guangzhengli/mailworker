import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = join(import.meta.dirname, "..", "src");

function filesUnder(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return filesUnder(path);
    return entry.name.endsWith(".ts") ? [path] : [];
  });
}

function importsOf(file: string): string[] {
  const source = readFileSync(file, "utf8");
  return [...source.matchAll(/from\s+"([^"]+)"/g)].map((match) => match[1]!);
}

const FORBIDDEN_IN_DOMAIN = [
  "@cloudflare/",
  "cloudflare:",
  "node:",
  "drizzle",
  "hono",
  "postal-mime",
];

describe("layering", () => {
  it("keeps the domain free of infrastructure imports", () => {
    const offenders: string[] = [];
    for (const file of filesUnder(join(SRC, "domain"))) {
      for (const specifier of importsOf(file)) {
        if (FORBIDDEN_IN_DOMAIN.some((banned) => specifier.startsWith(banned))) {
          offenders.push(`${file} imports ${specifier}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("detects a layer reference in either import style", () => {
    expect(referencesLayer("@core/domain/ports", "ports")).toBe(true);
    expect(referencesLayer("@core/domain/ports/transport", "ports")).toBe(true);
    expect(referencesLayer("../ports", "ports")).toBe(true);
    expect(referencesLayer("../../src/testing", "testing")).toBe(true);
    expect(referencesLayer("@core/domain", "ports")).toBe(false);
    // Must not fire on a filename that merely contains the layer name.
    expect(referencesLayer("@core/domain/transporters", "transport")).toBe(false);
  });

  it("keeps the domain from importing application code", () => {
    const offenders: string[] = [];
    for (const file of filesUnder(join(SRC, "domain"))) {
      for (const specifier of importsOf(file)) {
        if (referencesLayer(specifier, "application")) {
          offenders.push(`${file} imports ${specifier}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  const MAY_IMPORT: Readonly<Record<string, readonly string[]>> = {
    identity: [],
    mailbox: ["identity"],
    ingestion: ["mailbox", "identity"],
    delivery: ["mailbox", "identity"],
  };

  it.each(Object.keys(MAY_IMPORT))(
    "keeps the %s context within its dependencies",
    (context) => {
      const allowed = new Set([context, ...MAY_IMPORT[context]!]);
      const offenders: string[] = [];
      for (const file of filesUnder(join(SRC, "domain", context))) {
        for (const specifier of importsOf(file)) {
          const target = contextOf(specifier);
          if (target !== null && !allowed.has(target)) {
            offenders.push(`${relative(SRC, file)} imports ${specifier}`);
          }
        }
      }
      expect(offenders).toEqual([]);
    },
  );

  it("keeps the shared vocabulary from depending on any context", () => {
    const offenders: string[] = [];
    for (const file of filesUnder(join(SRC, "domain"))) {
      const name = relative(join(SRC, "domain"), file);
      if (name.includes("/") || name === "events.ts" || name === "index.ts") continue;
      for (const specifier of importsOf(file)) {
        const target = contextOf(specifier);
        if (target !== null) offenders.push(`${name} imports ${specifier}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("recognises a context in a specifier", () => {
    expect(contextOf("@core/domain/mailbox/inbox")).toBe("mailbox");
    expect(contextOf("@core/domain/identity")).toBe("identity");
    expect(contextOf("@core/domain/errors")).toBe(null);
    expect(contextOf("@core/domain/ports/system")).toBe(null);
    // A barrel import pulls in all four, so it is never allowed inside one.
    expect(contextOf("@core/domain")).toBe("*");
  });

  it("reaches other packages only through their public export", () => {
    const offenders: string[] = [];
    for (const file of filesUnder(SRC)) {
      for (const specifier of importsOf(file)) {
        if (isForeignDeepImport(specifier)) {
          offenders.push(`${file} imports ${specifier}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it("keeps the application layer off concrete adapters", () => {
    const offenders: string[] = [];
    for (const file of filesUnder(join(SRC, "application"))) {
      for (const specifier of importsOf(file)) {
        if (referencesLayer(specifier, "testing") || specifier.includes("infrastructure")) {
          offenders.push(`${file} imports ${specifier}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

function referencesLayer(specifier: string, layer: string): boolean {
  return new RegExp(`(^@[a-z]*/|/)${layer}(/|$)`).test(specifier);
}

const CONTEXTS = ["identity", "mailbox", "ingestion", "delivery"] as const;

function contextOf(specifier: string): string | null {
  if (specifier === "@core/domain") return "*";
  const match = /^@core\/domain\/([a-z-]+)/.exec(specifier);
  if (match === null) return null;
  return (CONTEXTS as readonly string[]).includes(match[1]!) ? match[1]! : null;
}

function isForeignDeepImport(specifier: string): boolean {
  return /^@/.test(specifier) && !/^@(core\/|mailworker\/)/.test(specifier);
}
