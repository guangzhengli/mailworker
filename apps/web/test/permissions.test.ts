import { env, SELF } from "cloudflare:test";
import type { ApiKeyDto } from "@mailworker/contract";
import { type Capabilities, canOpen, PAGES, type PagePath } from "@web/app/capabilities";
import { workerContext } from "@web/app/context";
import { loader as addresses } from "@web/app/routes/addresses";
import { loader as agents } from "@web/app/routes/agents";
import { loader as approvals } from "@web/app/routes/approvals";
import { loader as deliveries } from "@web/app/routes/deliveries";
import { loader as environments } from "@web/app/routes/environments";
import { loader as health } from "@web/app/routes/health";
import { loader as home } from "@web/app/routes/home";
import { loader as mail } from "@web/app/routes/mail";
import { loader as settings } from "@web/app/routes/settings";
import { loader as shell } from "@web/app/routes/shell";
import { loader as suppressions } from "@web/app/routes/suppressions";
import { createDb, schema } from "@web/workers/adapters";
import { createContainer } from "@web/workers/container";
import { seal } from "@web/workers/http/session";
import { RouterContextProvider } from "react-router";
import { beforeAll, describe, expect, it } from "vitest";

const ADMIN_KEY = "test-bootstrap-key";
const db = createDb(env.DB);

// biome-ignore lint/suspicious/noExplicitAny: each route has its own generated LoaderArgs
type AnyLoader = (args: any) => Promise<unknown>;

const LOADERS: Record<PagePath, AnyLoader> = {
  "/mail": mail,
  "/approvals": approvals,
  "/deliveries": deliveries,
  "/settings": settings,
  "/settings/addresses": addresses,
  "/settings/agents": agents,
  "/settings/environments": environments,
  "/settings/suppressions": suppressions,
  "/settings/health": health,
};

const PROFILES = {
  admin: null,
  approver: { scopes: ["message:read", "message:approve"] },
  reader: { scopes: ["message:read", "inbox:read"] },
  agent: { scopes: ["inbox:read", "inbox:write", "message:read", "message:send"], agent: true },
  ingest: { scopes: ["inbox:write", "message:read"], agent: true },
  sender: { scopes: ["message:send"], agent: true },
  injector: { scopes: ["message:inject"] },
  approveOnly: { scopes: ["message:approve"] },
} as const;

type Profile = keyof typeof PROFILES;
const tokens = new Map<Profile, string>();

beforeAll(async () => {
  await db.batch([db.delete(schema.apiKeys), db.delete(schema.agentIdentities)]);
  const admin = (path: string, body: unknown) =>
    SELF.fetch(`https://mailworker.test${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${ADMIN_KEY}` },
      body: JSON.stringify(body),
    });

  await admin("/v1/identities", { name: "bot" });
  for (const [name, spec] of Object.entries(PROFILES) as [
    Profile,
    (typeof PROFILES)[Profile],
  ][]) {
    if (spec === null) {
      tokens.set(name, ADMIN_KEY);
      continue;
    }
    const response = await admin("/v1/keys", {
      name,
      scopes: spec.scopes,
      ...("agent" in spec ? { identityName: "bot" } : {}),
    });
    if (!response.ok)
      throw new Error(`Cannot create the ${name} key: ${await response.text()}`);
    tokens.set(name, ((await response.json()) as ApiKeyDto & { token: string }).token);
  }
});

type Outcome = "ok" | "forbidden" | `redirect ${string}` | `status ${number}`;

async function argsFor(profile: Profile, path: string) {
  const context = new RouterContextProvider();
  context.set(workerContext, {
    env,
    ctx: { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext,
    container: createContainer(env),
  });
  const sealed = await seal(env, tokens.get(profile) ?? "", new Date());
  const request = new Request(`https://mailworker.test${path}`, {
    headers: { Cookie: `mw_session=${sealed}` },
  });
  return { request, context, params: {} } as never;
}

async function open(profile: Profile, path: string, loader: AnyLoader): Promise<Outcome> {
  try {
    await loader(await argsFor(profile, path));
    return "ok";
  } catch (error) {
    if (!(error instanceof Response)) throw error;
    if (error.status === 403) return "forbidden";
    if (error.status >= 300 && error.status < 400) {
      const location = new URL(error.headers.get("Location") ?? "", "https://mailworker.test");
      return `redirect ${location.pathname}`;
    }
    return `status ${error.status}`;
  }
}

async function capabilitiesFor(profile: Profile): Promise<Capabilities> {
  return (await shell(await argsFor(profile, "/"))) as Capabilities;
}

const PROFILE_NAMES = Object.keys(PROFILES) as Profile[];
const PAGE_PATHS = Object.keys(PAGES) as PagePath[];

describe("dashboard permissions", () => {
  it.each(PROFILE_NAMES)("%s: every page the navigation shows opens", async (profile) => {
    const capabilities = await capabilitiesFor(profile);
    const shown = PAGE_PATHS.filter((path) => canOpen(capabilities, path));

    const outcomes = Object.fromEntries(
      await Promise.all(
        shown.map(async (path) => [path, await open(profile, path, LOADERS[path])] as const),
      ),
    );
    expect(outcomes).toEqual(Object.fromEntries(shown.map((path) => [path, "ok"])));
  });

  it.each(PROFILE_NAMES)("%s: signing in lands on a page the key can open", async (profile) => {
    const capabilities = await capabilitiesFor(profile);
    const landed = await open(profile, "/", home);
    expect(landed).toMatch(/^redirect /);
    const target = landed.slice("redirect ".length) as PagePath;
    expect(PAGE_PATHS).toContain(target);
    expect(canOpen(capabilities, target)).toBe(true);
  });

  it("shows each key the pages its permissions allow", async () => {
    const everyone: PagePath[] = ["/settings", "/settings/health"];
    const expected: Record<Profile, PagePath[]> = {
      admin: PAGE_PATHS,
      approver: ["/mail", "/approvals", "/deliveries", ...everyone],
      reader: ["/mail", "/deliveries", "/settings", "/settings/addresses", "/settings/health"],
      agent: ["/mail", "/deliveries", "/settings", "/settings/addresses", "/settings/health"],
      ingest: ["/mail", "/deliveries", ...everyone],
      sender: everyone,
      injector: everyone,
      approveOnly: everyone,
    };

    for (const profile of PROFILE_NAMES) {
      const capabilities = await capabilitiesFor(profile);
      expect(
        PAGE_PATHS.filter((path) => canOpen(capabilities, path)),
        profile,
      ).toEqual(expected[profile]);
    }
  });

  it.each(PROFILE_NAMES)(
    "%s: approve buttons follow the same rule as the menu",
    async (profile) => {
      const capabilities = await capabilitiesFor(profile);
      if (!capabilities.readsMail) return;
      const data = (await approvals(await argsFor(profile, "/approvals"))) as {
        mayApprove: boolean;
      };
      expect(data.mayApprove).toBe(capabilities.mayApprove);
    },
  );
});
