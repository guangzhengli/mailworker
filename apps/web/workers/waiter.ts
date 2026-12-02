import { DurableObject } from "cloudflare:workers";
import type { AccountId, Caller, Message, MessageRepository, Waiter } from "@mailworker/core";
import { DomainError, WaitCriteria } from "@mailworker/core";

const LOOKBACK_LIMIT = 50;
const MAX_PENDING_WAITS = 50;

export class MessageWaiter extends DurableObject<Env> {
  readonly #pending = new Map<string, Pending>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
  }

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected a WebSocket upgrade.", { status: 426 });
    }

    const url = new URL(request.url);
    const visibility = url.searchParams.get("visibility");
    const inboxId = url.searchParams.get("inbox");
    const identity = url.searchParams.get("identity");
    if (
      (visibility !== "account" && visibility !== "identity") ||
      (visibility === "identity" && identity === null) ||
      (visibility === "account" && identity !== null)
    ) {
      return new Response("Missing authenticated visibility marker.", { status: 403 });
    }
    const identityId = visibility === "identity" ? identity : null;
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ inboxId, identityId } satisfies SocketFilter);

    return new Response(null, { status: 101, webSocket: client });
  }

  async listen(
    waitId: string,
    criteria: WaitCriteria,
    timeoutMs: number,
  ): Promise<Message | null> {
    if (this.#pending.size >= MAX_PENDING_WAITS && !this.#pending.has(waitId)) {
      throw new Error(`Too many concurrent waits (maximum ${MAX_PENDING_WAITS}).`);
    }
    return await new Promise<Message | null>((resolve) => {
      const timer = setTimeout(() => {
        this.#pending.delete(waitId);
        resolve(null);
      }, timeoutMs);
      this.#pending.set(waitId, { criteria, resolve, timer });
    });
  }

  async cancel(waitId: string): Promise<void> {
    const pending = this.#pending.get(waitId);
    if (pending === undefined) return;
    clearTimeout(pending.timer);
    this.#pending.delete(waitId);
    pending.resolve(null);
  }

  async notify(message: Message): Promise<void> {
    for (const [waitId, pending] of this.#pending) {
      if (!WaitCriteria.matches(message, pending.criteria)) continue;
      clearTimeout(pending.timer);
      this.#pending.delete(waitId);
      pending.resolve(message);
    }
    this.#broadcast(message);
  }

  #broadcast(message: Message): void {
    const sockets = this.ctx.getWebSockets();
    if (sockets.length === 0) return;

    const event: LiveEvent = {
      type: "message.received",
      id: message.id,
      inboxId: message.inboxId,
      receivedAt: message.receivedAt.toISOString(),
    };
    const payload = JSON.stringify(event);

    for (const socket of sockets) {
      const filter = socket.deserializeAttachment() as SocketFilter | null;
      if (filter === null || !("identityId" in filter)) {
        socket.close(1012, "Reconnect to refresh authorization.");
        continue;
      }
      if (filter.identityId !== null && filter.identityId !== message.identityId) continue;
      if (filter?.inboxId != null && filter.inboxId !== message.inboxId) continue;
      try {
        socket.send(payload);
      } catch {
        // Already gone. `webSocketClose` will not fire for it either.
      }
    }
  }

  async pendingCount(): Promise<number> {
    return this.#pending.size;
  }
}

interface Pending {
  readonly criteria: WaitCriteria;
  readonly resolve: (message: Message | null) => void;
  readonly timer: ReturnType<typeof setTimeout>;
}

/** What a socket asked to hear about, kept where hibernation cannot lose it. */
interface SocketFilter {
  readonly inboxId: string | null;
  readonly identityId: string | null;
}

export interface LiveEvent {
  readonly type: "message.received";
  readonly id: string;
  readonly inboxId: string;
  readonly receivedAt: string;
}

export function waiterFor(
  namespace: DurableObjectNamespace<MessageWaiter>,
  accountId: AccountId,
): DurableObjectStub<MessageWaiter> {
  return namespace.get(namespace.idFromName(accountId));
}

export class DurableWaiter implements Waiter {
  constructor(
    private readonly namespace: DurableObjectNamespace<MessageWaiter>,
    private readonly messages: MessageRepository,
  ) {}

  async wait(ctx: Caller, criteria: WaitCriteria, timeoutMs: number): Promise<Message | null> {
    const stub = this.stubFor(ctx);
    const waitId = crypto.randomUUID();

    if ((await stub.pendingCount()) >= MAX_PENDING_WAITS) {
      throw new DomainError(
        "wait_capacity_exceeded",
        `This environment already has ${MAX_PENDING_WAITS} concurrent waits.`,
        { maximum: MAX_PENDING_WAITS },
      );
    }

    const listening = stub.listen(waitId, criteria, timeoutMs).then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    );

    const stored = await this.lookBack(ctx, criteria);
    if (stored !== null) {
      await stub.cancel(waitId).catch(() => undefined);
      return stored;
    }

    const notified = await listening;
    if (!notified.ok) throw notified.error;
    if (notified.value !== null) return notified.value;
    // Close the insert→notify failure window: if the DO RPC was lost after D1
    // committed, the listener can time out even though the answer exists.
    return await this.lookBack(ctx, criteria);
  }

  async notify(ctx: Caller, message: Message): Promise<void> {
    await this.stubFor(ctx).notify(message);
  }

  private stubFor(ctx: Caller): DurableObjectStub<MessageWaiter> {
    return waiterFor(this.namespace, ctx.accountId);
  }

  private async lookBack(ctx: Caller, criteria: WaitCriteria): Promise<Message | null> {
    const page = await this.messages.list(ctx, {
      direction: "inbound",
      limit: LOOKBACK_LIMIT,
      order: "desc",
      ...(criteria.inboxId === undefined ? {} : { inboxId: criteria.inboxId }),
      ...(criteria.from === undefined ? {} : { from: criteria.from }),
      ...(criteria.after === undefined ? {} : { after: criteria.after }),
      ...(criteria.identityId === undefined ? {} : { identityId: criteria.identityId }),
    });

    for (const summary of page.items) {
      if (!WaitCriteria.couldMatch(summary, criteria)) continue;
      const message = await this.messages.findById(ctx, summary.id);
      if (message !== null && WaitCriteria.matches(message, criteria)) return message;
    }
    return null;
  }
}
