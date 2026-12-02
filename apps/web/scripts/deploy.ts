import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const WEB_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const CONFIG = join(WEB_DIR, "wrangler.jsonc");
const MIGRATIONS = join(WEB_DIR, "migrations");
const DB = "mailworker";
const WORKER = "mailworker";

/** Deploy is a mutation; --dry-run stops after the plan. */
const DRY_RUN = process.argv.includes("--dry-run");

const DESTRUCTIVE = [
  /\bDROP\s+TABLE\b/i,
  /\bDROP\s+COLUMN\b/i,
  /\bDROP\s+(INDEX|TRIGGER)\b/i,
  /\bRENAME\s+(TO|COLUMN)\b/i,
  /__new_/i,
];

/** Opt out of the ordering guess, per file. */
const AFTER_DEPLOY_MARKER = /^--\s*mailworker:\s*after-deploy\b/im;

function run(command: string, args: string[], capture = false): string {
  const output = execFileSync(command, args, {
    cwd: WEB_DIR,
    encoding: "utf8",
    stdio: capture ? ["inherit", "pipe", "pipe"] : "inherit",
  });
  return output ?? "";
}

const wrangler = (args: string[], capture = false) =>
  run("./node_modules/.bin/wrangler", args, capture);

function fail(reason: string, fix: string[]): never {
  console.error(`\n✗ ${reason}\n`);
  for (const line of fix) console.error(`  ${line}`);
  console.error("");
  process.exit(1);
}

function checkConfig(): void {
  const text = readFileSync(CONFIG, "utf8");

  if (text.includes("PLACEHOLDER_RUN_MAILWORKER_DEPLOY")) {
    fail("wrangler.jsonc still carries the placeholder database_id.", [
      "The real id is not committed. Restore it:",
      '  "database_id": "<the uuid from `wrangler d1 list`>"',
    ]);
  }

  if (/"new_classes"/.test(text)) {
    fail("wrangler.jsonc uses new_classes, not new_sqlite_classes.", [
      "Cloudflare no longer creates KV-backed Durable Object namespaces, and",
      "MessageWaiter is already registered as SQLite. Change it back to:",
      '  "new_sqlite_classes": ["MessageWaiter"]',
    ]);
  }
}

function checkDurableObjects(): void {
  const resolved = join(WEB_DIR, "build/server/wrangler.json");
  if (!existsSync(resolved)) return;

  const config = JSON.parse(readFileSync(resolved, "utf8"));
  const bound: string[] = (config.durable_objects?.bindings ?? []).map(
    (binding: { class_name: string }) => binding.class_name,
  );
  const migrated = new Set<string>();
  for (const entry of config.migrations ?? []) {
    for (const name of entry.new_sqlite_classes ?? []) migrated.add(name);
    for (const name of entry.new_classes ?? []) migrated.add(name);
    for (const rename of entry.renamed_classes ?? []) migrated.add(rename.to);
  }

  const missing = bound.filter((name) => !migrated.has(name));
  if (missing.length > 0) {
    const tag = `v${(config.migrations?.length ?? 0) + 1}`;
    fail(`Durable Object class not in any migration: ${missing.join(", ")}`, [
      "Append an entry to migrations[] in wrangler.jsonc — the history is",
      "append-only, so add to it rather than editing what is there:",
      `  { "tag": "${tag}", "new_sqlite_classes": ${JSON.stringify(missing)} }`,
      "",
      "A rename is `renamed_classes`, and `wrangler rollback` cannot undo either.",
    ]);
  }
}

interface MigrationPlan {
  readonly before: string[];
  readonly after: string[];
}

function planMigrations(): MigrationPlan {
  const listed = wrangler(["d1", "migrations", "list", DB, "--remote"], true);
  if (/No migrations to apply/i.test(listed)) return { before: [], after: [] };

  const pending = readdirSync(MIGRATIONS)
    .filter((name) => name.endsWith(".sql") && listed.includes(name))
    .sort();

  const before: string[] = [];
  const after: string[] = [];
  const ambiguous: string[] = [];

  for (const name of pending) {
    const sql = readFileSync(join(MIGRATIONS, name), "utf8");
    if (AFTER_DEPLOY_MARKER.test(sql)) {
      after.push(name);
    } else if (DESTRUCTIVE.some((pattern) => pattern.test(sql))) {
      ambiguous.push(name);
    } else {
      before.push(name);
    }
  }

  if (ambiguous.length > 0) {
    fail(
      `Migration looks destructive, so its order is not mine to guess: ${ambiguous.join(", ")}`,
      [
        "A dropped column, a dropped table, a rename or a drizzle table-rebuild",
        "must run AFTER the deploy — the old code is still querying it until then.",
        "",
        "If that is what this is, put this on the first line of the file:",
        "  -- mailworker: after-deploy",
        "",
        "If it is additive and only matched the pattern by accident, say so the",
        "same way — the marker only moves it after the deploy, which is safe for",
        "an additive change too.",
        "",
        "Take an export first either way; a successful migration can still be the",
        "wrong one, and this is the only copy you control:",
        `  wrangler d1 export ${DB} --remote --output backup.sql`,
      ],
    );
  }

  return { before, after };
}

function applyBeforeMigrations(plan: MigrationPlan): void {
  if (plan.after.length === 0) {
    wrangler(["d1", "migrations", "apply", DB, "--remote"]);
    return;
  }

  const scopedConfig = join(WEB_DIR, ".wrangler-predeploy.jsonc");
  const source = readFileSync(CONFIG, "utf8");
  const migrationsDir = '"migrations_dir": "migrations"';
  const pattern = `migrations/{${plan.before.join(",")}}`;
  const narrowed = source.replace(
    migrationsDir,
    `${migrationsDir},\n      "migrations_pattern": ${JSON.stringify(pattern)}`,
  );
  if (narrowed === source) {
    fail("Could not create the scoped pre-deploy migration config.", [
      `Expected ${migrationsDir} in wrangler.jsonc.`,
    ]);
  }

  writeFileSync(scopedConfig, narrowed, { mode: 0o600 });
  try {
    wrangler(["d1", "migrations", "apply", DB, "--remote", "--config", scopedConfig]);
  } finally {
    if (existsSync(scopedConfig)) unlinkSync(scopedConfig);
  }
}

/**
 * The version to roll back to, written down before it stops being obvious.
 *
 * After the deploy it is one entry down a list; before, it is unambiguous.
 */
function recordRollbackTarget(): string | null {
  const status = wrangler(["deployments", "status", "--name", WORKER], true);
  const version = /Version\(s\):\s*\(100%\)\s*([0-9a-f-]{36})/.exec(status)?.[1] ?? null;
  if (version === null) return null;

  const target = join(WEB_DIR, ".wrangler", "previous-version-id");
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, `${version}\n`);
  return version;
}

function warnOnQueuePayload(): void {
  const changed = run(
    "git",
    ["status", "--porcelain", "workers/adapters/queues.ts"],
    true,
  ).trim();
  if (changed === "") return;

  console.warn("\n⚠ workers/adapters/queues.ts has uncommitted changes.");
  console.warn("  If QueuedDispatch changed shape, this deploy needs to be two:");
  console.warn("  first a consumer reading both shapes, then the producer once the");
  console.warn("  queue has drained. A shape the new consumer cannot read is mail lost");
  console.warn("  to the DLQ. `toQueuedDispatch` is where the tolerance lives.\n");
}

/** Where to prove the deploy landed. The workers.dev name is not always reachable. */
function deploymentUrl(): string | null {
  if (process.env.MAILWORKER_DEPLOY_URL !== undefined) return process.env.MAILWORKER_DEPLOY_URL;
  const route = /"pattern":\s*"([^"]+)"/.exec(readFileSync(CONFIG, "utf8"))?.[1];
  return route === undefined ? null : `https://${route}`;
}

async function smokeTest(url: string): Promise<void> {
  for (let attempt = 1; attempt <= 5; attempt++) {
    try {
      const response = await fetch(`${url}/v1`);
      if (response.status === 401) {
        console.log(`✓ ${url}/v1 → 401`);
        return;
      }
      console.log(`  ${url}/v1 → ${response.status}, retrying…`);
    } catch (error) {
      console.log(`  ${url} unreachable (${String(error)}), retrying…`);
    }
    await new Promise((resolve) => setTimeout(resolve, 3000));
  }

  console.error(`\n⚠ ${url}/v1 never answered 401. The deploy may still be fine —`);
  console.error("  check the URL by hand before rolling back.");
  console.error(`  Rollback: wrangler rollback $(cat .wrangler/previous-version-id)\n`);
  process.exit(1);
}

async function main(): Promise<void> {
  checkConfig();
  const plan = planMigrations();
  warnOnQueuePayload();

  console.log("\nPlan:");
  if (plan.before.length > 0) console.log(`  migrate (additive)  ${plan.before.join(", ")}`);
  console.log("  build");
  console.log("  deploy");
  if (plan.after.length > 0) console.log(`  migrate (destructive) ${plan.after.join(", ")}`);
  if (plan.before.length === 0 && plan.after.length === 0)
    console.log("  (no migrations pending)");

  if (DRY_RUN) {
    console.log("\n--dry-run: nothing was changed.\n");
    return;
  }

  const rollbackTo = recordRollbackTarget();
  if (rollbackTo !== null) console.log(`\nRollback target: ${rollbackTo}`);

  if (plan.before.length > 0) {
    applyBeforeMigrations(plan);
  }

  run("./node_modules/.bin/vite", ["build"]);
  checkDurableObjects();
  wrangler(["deploy"]);

  if (plan.after.length > 0) {
    wrangler(["d1", "migrations", "apply", DB, "--remote"]);
  }

  const url = deploymentUrl();
  if (url === null) {
    console.log("\nNo route in wrangler.jsonc; set MAILWORKER_DEPLOY_URL to smoke-test.\n");
    return;
  }
  await smokeTest(url);
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
