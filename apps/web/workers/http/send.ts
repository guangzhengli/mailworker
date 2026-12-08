import type {
  ResolveIssuesResponse,
  SendBatchResponse,
  SendResponse,
} from "@mailworker/contract";
import {
  addSuppressionBody,
  idempotencyKey,
  listDeliveriesQuery,
  rejectDeliveryBody,
  resolveIssuesBody,
  sendBatchBody,
  sendBody,
  toDeliveryDto,
  toDeliveryEventDto,
  toSendBatchItem,
} from "@mailworker/contract";
import { Delivery, EmailAddress, Ulid } from "@mailworker/core";
import type { HttpEnv } from "@web/workers/http/env";
import { compact, invalid } from "@web/workers/http/errors";
import { Hono } from "hono";

export const send = new Hono<HttpEnv>()

  .post("/", async (c) => {
    const parsed = sendBody.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return invalid(c, parsed.error);

    const header = c.req.header("Idempotency-Key");
    if (header !== undefined) {
      const checked = idempotencyKey.safeParse(header);
      if (!checked.success) return invalid(c, checked.error);
    }
    const result = await c.var.services.delivery.send(c.var.caller, {
      ...parsed.data,
      ...(header === undefined ? {} : { idempotencyKey: header }),
    });

    const body: SendResponse = {
      outcome: result.outcome,
      delivery: toDeliveryDto(result.delivery),
    } as SendResponse;

    return c.json(body, result.outcome === "duplicate" ? 200 : 202);
  })

  .post("/batch", async (c) => {
    const parsed = sendBatchBody.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return invalid(c, parsed.error);

    const results = await c.var.services.delivery.sendBatch(c.var.caller, parsed.data.messages);
    const items = results.map(toSendBatchItem);
    const failed = items.filter((item) => item.outcome === "error").length;

    const body: SendBatchResponse = {
      items,
      accepted: items.length - failed,
      failed,
    };
    return c.json(body, 207);
  })

  .get("/", async (c) => {
    const parsed = listDeliveriesQuery.safeParse(c.req.query());
    if (!parsed.success) return invalid(c, parsed.error);

    const { identity, issue, ...rest } = parsed.data;
    const page = await c.var.services.delivery.list(
      c.var.caller,
      compact({
        ...rest,
        identityId: identity,
        ...(issue === undefined
          ? {}
          : { statusIn: Delivery.PROBLEM_STATUSES, resolved: issue === "resolved" }),
      }),
    );
    return c.json({ items: page.items.map(toDeliveryDto), cursor: page.cursor });
  })

  .post("/resolve", async (c) => {
    const parsed = resolveIssuesBody.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return invalid(c, parsed.error);
    const resolved = await c.var.services.delivery.resolveAll(
      c.var.caller,
      compact({
        upTo: parsed.data.before === undefined ? undefined : new Date(parsed.data.before),
        identityId: parsed.data.identity,
      }),
    );
    const body: ResolveIssuesResponse = { resolved };
    return c.json(body);
  })

  .get("/:id", async (c) => {
    const { delivery, events } = await c.var.services.delivery.timeline(
      c.var.caller,
      Ulid.parse(c.req.param("id")),
    );
    return c.json({
      delivery: toDeliveryDto(delivery),
      events: events.map(toDeliveryEventDto),
    });
  })

  .post("/:id/approve", async (c) => {
    const delivery = await c.var.services.delivery.approve(
      c.var.caller,
      Ulid.parse(c.req.param("id")),
    );
    return c.json(toDeliveryDto(delivery));
  })

  .post("/:id/resolve", async (c) => {
    const delivery = await c.var.services.delivery.resolve(
      c.var.caller,
      Ulid.parse(c.req.param("id")),
    );
    return c.json(toDeliveryDto(delivery));
  })

  .post("/:id/reopen", async (c) => {
    const delivery = await c.var.services.delivery.reopen(
      c.var.caller,
      Ulid.parse(c.req.param("id")),
    );
    return c.json(toDeliveryDto(delivery));
  })

  .post("/:id/reject", async (c) => {
    const parsed = rejectDeliveryBody.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return invalid(c, parsed.error);
    const delivery = await c.var.services.delivery.reject(
      c.var.caller,
      Ulid.parse(c.req.param("id")),
      parsed.data.reason ?? "Declined by reviewer",
    );
    return c.json(toDeliveryDto(delivery));
  });

export const suppressions = new Hono<HttpEnv>()

  .get("/", async (c) => {
    const entries = await c.var.services.delivery.listSuppressions(c.var.caller);
    return c.json({
      items: entries.map((entry) => ({
        address: entry.address,
        reason: entry.reason,
        source: entry.source,
        createdAt: entry.createdAt.toISOString(),
      })),
    });
  })

  .post("/", async (c) => {
    const parsed = addSuppressionBody.safeParse(await c.req.json().catch(() => ({})));
    if (!parsed.success) return invalid(c, parsed.error);

    await c.var.services.delivery.suppress(c.var.caller, {
      address: parsed.data.address,
      reason: parsed.data.reason ?? "manual",
      source: "local",
    });
    return c.body(null, 204);
  })

  .delete("/:address", async (c) => {
    await c.var.services.delivery.unsuppress(
      c.var.caller,
      EmailAddress.parse(decodeURIComponent(c.req.param("address"))),
    );
    return c.body(null, 204);
  });
