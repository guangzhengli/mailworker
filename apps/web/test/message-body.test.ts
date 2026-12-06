import { env, SELF } from "cloudflare:test";
import type { InboxDto, MessageDto } from "@mailworker/contract";
import { workerContext } from "@web/app/context";
import { loader } from "@web/app/routes/message-body";
import { createDb, schema } from "@web/workers/adapters";
import { createContainer } from "@web/workers/container";
import entry from "@web/workers/entry";
import { seal } from "@web/workers/http/session";
import { RouterContextProvider } from "react-router";
import { beforeEach, describe, expect, it } from "vitest";

const ADMIN_KEY = "test-bootstrap-key";
const DOMAIN = "mail.example.com";
const db = createDb(env.DB);

beforeEach(async () => {
  await db.batch([
    db.delete(schema.attachments),
    db.delete(schema.messages),
    db.delete(schema.inboxes),
    db.delete(schema.domains),
  ]);
  await db.insert(schema.domains).values({
    id: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
    accountId: "default",
    name: DOMAIN,
    zoneId: null,
    inboundEnabled: true,
    sendingStatus: "verified",
    catchallMode: "reject",
    catchallInbox: null,
    autocreatePattern: null,
    createdAt: new Date().toISOString(),
  });
});

async function api(path: string, init: RequestInit = {}): Promise<Response> {
  return await SELF.fetch(`https://mailworker.test${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${ADMIN_KEY}`, ...(init.headers ?? {}) },
  });
}

/** Delivers an HTML message through the real `email()` handler and returns its id. */
async function seedMessage(html: string): Promise<string> {
  const inbox = (await (
    await api("/v1/inboxes", {
      method: "POST",
      body: JSON.stringify({ prefix: "agent", domain: DOMAIN, kind: "persistent" }),
    })
  ).json()) as InboxDto;

  const raw = [
    "From: Acme Security <noreply@sender.test>",
    `To: ${inbox.address}`,
    "Subject: Styled",
    `Message-ID: <${crypto.randomUUID()}@sender.test>`,
    "Date: Wed, 01 Jul 2026 12:00:00 +0000",
    "Content-Type: text/html; charset=utf-8",
    "",
    html,
    "",
  ].join("\r\n");

  await entry.email(
    {
      from: "noreply@sender.test",
      to: inbox.address,
      raw: new Response(raw).body!,
      rawSize: raw.length,
      headers: new Headers(),
      setReject() {},
      forward: async () => {},
      reply: async () => {},
    } as unknown as ForwardableEmailMessage,
    env as unknown as Env,
  );

  const page = (await (await api(`/v1/messages?inbox=${inbox.id}`)).json()) as {
    items: MessageDto[];
  };
  return page.items[0]!.id;
}

async function fetchBody(id: string, search = "", cookie = ""): Promise<Response> {
  const context = new RouterContextProvider();
  context.set(workerContext, {
    env,
    ctx: { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext,
    container: createContainer(env),
  });
  const sealed = await seal(env, ADMIN_KEY, new Date());

  return (await loader({
    context,
    request: new Request(`https://mailworker.test/messages/${id}/body${search}`, {
      headers: { Cookie: `mw_session=${sealed}${cookie === "" ? "" : `; ${cookie}`}` },
    }),
    params: { id },
  } as never)) as Response;
}

function nonceOf(csp: string): string | null {
  return /script-src 'nonce-([^']+)'/.exec(csp)?.[1] ?? null;
}

describe("GET /messages/:id/body", () => {
  it("serves the message with its structure and inline CSS intact", async () => {
    const id = await seedMessage('<h1 style="color:#a8542a">Receipt</h1><p>Total: $49.00</p>');
    const response = await fetchBody(id);
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("text/html");
    expect(html).toContain("Receipt");
    expect(html).toContain("color:#a8542a");
  });

  it("admits only the nonced height reporter, and a fresh nonce each time", async () => {
    const id = await seedMessage(
      '<p onclick="steal()">Hi</p><script>steal()</script><a href="javascript:steal()">go</a>',
    );

    const response = await fetchBody(id);
    const html = await response.text();
    const csp = response.headers.get("Content-Security-Policy") ?? "";
    const nonce = nonceOf(csp);

    expect(nonce).not.toBeNull();
    // The sanitizer got there first; the CSP is what holds if it ever does not.
    expect(html).not.toContain("onclick");
    expect(html).not.toContain("javascript:");
    // Exactly one script in the document, and it is ours.
    expect(html.match(/<script/g)).toHaveLength(1);
    expect(html).toContain(`<script nonce="${nonce}">`);
    expect(html).toContain("mailworkerBodyHeight");
    expect(csp).toContain("default-src 'none'");
    expect(/script-src[^;]*unsafe-(inline|eval)/.test(csp)).toBe(false);

    // A nonce reused across responses is a nonce an attacker can look up.
    const second = await fetchBody(id);
    expect(nonceOf(second.headers.get("Content-Security-Policy") ?? "")).not.toBe(nonce);
  });

  it("posts the height only to the dashboard's own origin", async () => {
    const id = await seedMessage("<p>Hi</p>");
    const html = await fetchBody(id).then((response) => response.text());

    // A `*` target would hand the height — and anything later added beside it —
    // to whatever page has framed the dashboard.
    expect(html).toContain(
      'parent.postMessage({ mailworkerBodyHeight: height }, "https://mailworker.test")',
    );
  });

  it("loads remote images through the signed proxy by default", async () => {
    const id = await seedMessage('<p>Hi</p><img src="https://tracker.test/x.gif">');

    const response = await fetchBody(id);
    const html = await response.text();
    const src = /<img src="([^"]+)"/.exec(html)?.[1]?.replaceAll("&amp;", "&") ?? "";
    // The browser only ever talks to this origin; the sender's URL is a parameter.
    expect(src.startsWith("/img?u=https%3A%2F%2Ftracker.test%2Fx.gif&s=")).toBe(true);
    expect(/[^-]src="https:\/\/tracker\.test/.test(html)).toBe(false);
    expect(response.headers.get("Content-Security-Policy")).toContain(
      "img-src data: https://mailworker.test;",
    );
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
  });

  it("blocks remote images at muted addresses, the ask preference, or ?images=0", async () => {
    const id = await seedMessage('<p>Hi</p><img src="https://tracker.test/x.gif">');

    for (const blocked of [
      await fetchBody(id, "?images=0"),
      await fetchBody(id, "", "mw_images=ask"),
    ]) {
      const html = await blocked.text();
      // Parked on `data-blocked-src`, so the in-frame link can restore it.
      expect(html).toContain('data-blocked-src="https://tracker.test/x.gif"');
      expect(html).toContain('href="?images=1"');
      expect(html).not.toContain("/img?");
      expect(blocked.headers.get("Content-Security-Policy")).toContain("img-src data:;");
    }

    const override = await fetchBody(id, "?images=1", "mw_images=ask");
    expect(await override.text()).toContain("/img?u=");

    const message = (await (await api(`/v1/messages/${id}`)).json()) as MessageDto;
    await api(`/v1/inboxes/${message.inboxId}`, {
      method: "PATCH",
      body: JSON.stringify({ muted: true }),
    });
    const muted = await fetchBody(id);
    expect(await muted.text()).toContain("data-blocked-src");
  });
});
