import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = join(import.meta.dirname, "..", "app");

type Rule = {
  readonly pattern: RegExp;
  readonly message: string;
  readonly inPrimitives: boolean;
};

const RULES: readonly Rule[] = [
  {
    pattern: /\btext-\[\d+(\.\d+)?(px|rem)\]/,
    message: "arbitrary font size — use text-2xs/xs/sm/base/lg/xl",
    inPrimitives: true,
  },
  {
    pattern: /\brounded-(\[[^\]]+\]|3xl|4xl)/,
    message: "off-scale radius — use rounded-sm/md/lg/xl or rounded-control",
    inPrimitives: false,
  },
  {
    pattern: /\brounded-(3xl|4xl)\b/,
    message: "pill radius on a control — use rounded-control",
    inPrimitives: true,
  },
  {
    pattern: /\btext-(muted-)?foreground\b/,
    message: "shadcn text colour — use text-title/body/secondary-text/hint",
    inPrimitives: false,
  },
  {
    pattern: /\bshadow-(xl|2xl)\b/,
    message: "heavy shadow — surfaces use borders; floating layers use shadow-md/lg",
    inPrimitives: true,
  },
  {
    pattern: /(#[0-9a-fA-F]{3,8}\b|\b(oklch|rgb|rgba|hsl)\()/,
    message: "colour literal — add or use a token in styles.css",
    inPrimitives: true,
  },
];

const EXEMPT = new Set(["theme.tsx"]);

function* files(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* files(path);
    else if (path.endsWith(".tsx")) yield path;
  }
}

let failures = 0;
for (const path of files(ROOT)) {
  const rel = relative(ROOT, path);
  if (EXEMPT.has(rel)) continue;
  const primitive = rel.startsWith("components/ui/");
  readFileSync(path, "utf8")
    .split("\n")
    .forEach((line, index) => {
      const trimmed = line.trim();
      if (trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*"))
        return;
      for (const rule of RULES) {
        if (primitive && !rule.inPrimitives) continue;
        if (rule.pattern.test(line)) {
          failures++;
          console.error(
            `app/${rel}:${index + 1}  ${rule.message}\n    ${trimmed.slice(0, 120)}`,
          );
        }
      }
    });
}

if (failures > 0) {
  console.error(`\n${failures} design-system violation(s).`);
  process.exit(1);
}
console.log("UI check passed.");
