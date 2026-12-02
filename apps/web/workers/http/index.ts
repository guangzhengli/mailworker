import type { DiagnosticsDto } from "@mailworker/contract";
import type { AccountId } from "@mailworker/core";
import { createContainer } from "@web/workers/container";
import { labels, notes } from "@web/workers/http/annotations";
import { authenticate } from "@web/workers/http/auth";
import { capabilities } from "@web/workers/http/capabilities";
import type { HttpEnv } from "@web/workers/http/env";
import { failure, onError } from "@web/workers/http/errors";
import { environments, identities, keys, webhooks } from "@web/workers/http/identity";
import { inboxes } from "@web/workers/http/inboxes";
import { ingest, messages, threads } from "@web/workers/http/messages";
import { send, suppressions } from "@web/workers/http/send";
import { Hono } from "hono";

export const app = new Hono<HttpEnv>()
  .onError(onError)

  .notFound((c) => failure(c, "not_found", `No route for ${c.req.method} ${c.req.path}.`))

  .get("/v1/health", (c) => c.json({ status: "ok" }))

  .use("/v1/*", async (c, next) => {
    const container = createContainer(c.env);
    c.set("container", container);
    c.set("services", container.services);
    await next();
  })

  .use("/v1/*", async (c, next) => {
    const target = c.req.header("X-Mailworker-Environment");
    const caller = await authenticate(
      c.var.container,
      c.env,
      c.req.header("Authorization"),
      new Date(),
      target === undefined ? undefined : (target as AccountId),
    );
    c.set("caller", caller);
    await next();
  })

  .route("/v1/environments", environments)
  .route("/v1/capabilities", capabilities)
  .route("/v1/inboxes", inboxes)
  .route("/v1/messages", messages)
  .route("/v1/threads", threads)
  .route("/v1/labels", labels)
  .route("/v1/notes", notes)
  .route("/v1/ingest", ingest)
  .route("/v1/send", send)
  .route("/v1/suppressions", suppressions)
  .route("/v1/identities", identities)
  .route("/v1/keys", keys)
  .route("/v1/webhooks", webhooks)

  .get("/v1/diagnostics", async (c) => {
    const domains = await c.var.services.delivery.diagnose(c.var.caller);
    const body: DiagnosticsDto = {
      domains: domains.map((diagnosis) => ({
        domain: diagnosis.domain,
        status: diagnosis.status,
        checks: diagnosis.checks.map((check) => ({
          name: check.name,
          status: check.status,
          detail: check.detail,
          ...(check.fix === undefined ? {} : { fix: check.fix }),
        })),
      })),
      deployment: {
        sendingConfigured: c.env.SEND_EMAIL !== undefined,
        dispatchQueueConfigured: c.env.DISPATCH_QUEUE !== undefined,
      },
    };
    return c.json(body);
  });
