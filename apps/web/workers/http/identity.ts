import {
  createEnvironmentBody,
  createIdentityBody,
  createKeyBody,
  createWebhookBody,
  toAgentIdentityDto,
  toApiKeyDto,
  toEnvironmentDto,
  toWebhookDto,
  updateEnvironmentBody,
} from "@mailworker/contract";
import type { DomainEventType } from "@mailworker/core";
import { AccountId, Ulid } from "@mailworker/core";
import type { HttpEnv } from "@web/workers/http/env";
import { compact, invalid } from "@web/workers/http/errors";
import { Hono } from "hono";

export const environments = new Hono<HttpEnv>()

  .post("/", async (c) => {
    const parsed = createEnvironmentBody.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return invalid(c, parsed.error);

    const account = await c.var.services.identity.createEnvironment(
      c.var.caller,
      compact(parsed.data),
    );
    return c.json(toEnvironmentDto(account), 201);
  })

  .patch("/:id", async (c) => {
    const parsed = updateEnvironmentBody.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return invalid(c, parsed.error);

    const account = await c.var.services.identity.updateEnvironment(
      c.var.caller,
      AccountId.parse(c.req.param("id")),
      compact(parsed.data),
    );
    return c.json(toEnvironmentDto(account));
  })

  .get("/", async (c) => {
    const all = await c.var.services.identity.listEnvironments(c.var.caller);
    return c.json({ items: all.map(toEnvironmentDto) });
  });

export const identities = new Hono<HttpEnv>()

  .post("/", async (c) => {
    const parsed = createIdentityBody.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return invalid(c, parsed.error);

    const identity = await c.var.services.identity.createIdentity(
      c.var.caller,
      compact(parsed.data),
    );
    return c.json(toAgentIdentityDto(identity), 201);
  })

  .get("/", async (c) => {
    const all = await c.var.services.identity.listIdentities(c.var.caller);
    return c.json({ items: all.map(toAgentIdentityDto) });
  });

export const keys = new Hono<HttpEnv>()

  .post("/", async (c) => {
    const parsed = createKeyBody.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return invalid(c, parsed.error);

    const { expiresAt, ...rest } = parsed.data;
    const minted = await c.var.services.identity.createKey(
      c.var.caller,
      compact({
        ...rest,
        expiresAt: expiresAt === undefined ? undefined : new Date(expiresAt),
      }),
    );
    return c.json({ ...toApiKeyDto(minted.key), token: minted.token }, 201);
  })

  .get("/", async (c) => {
    const all = await c.var.services.identity.listKeys(c.var.caller);
    return c.json({ items: all.map(toApiKeyDto) });
  })

  .delete("/:id", async (c) => {
    const key = await c.var.services.identity.revokeKey(
      c.var.caller,
      Ulid.parse(c.req.param("id")),
    );
    return c.json(toApiKeyDto(key));
  });

export const webhooks = new Hono<HttpEnv>()

  .post("/", async (c) => {
    const parsed = createWebhookBody.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return invalid(c, parsed.error);

    const subscription = await c.var.services.delivery.createWebhook(
      c.var.caller,
      compact({
        url: parsed.data.url,
        events: parsed.data.events as DomainEventType[] | undefined,
      }),
    );
    return c.json({ ...toWebhookDto(subscription), secret: subscription.secret }, 201);
  })

  .get("/", async (c) => {
    const all = await c.var.services.delivery.listWebhooks(c.var.caller);
    return c.json({ items: all.map(toWebhookDto) });
  })

  .delete("/:id", async (c) => {
    await c.var.services.delivery.deleteWebhook(c.var.caller, Ulid.parse(c.req.param("id")));
    return c.body(null, 204);
  });
