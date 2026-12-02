import type { Caller, DispatchQueue, DomainEvent, EventBus, Ulid } from "@mailworker/core";

export interface QueuedDispatch {
  readonly accountId: string;
  readonly deliveryId: string;
}

/**
 * Retries and the dead-letter queue are Cloudflare's, configured in
 * wrangler.jsonc rather than written here.
 */
export class QueueDispatch implements DispatchQueue {
  constructor(private readonly queue: Queue<QueuedDispatch>) {}

  async enqueue(ctx: Caller, deliveryId: Ulid): Promise<void> {
    await this.queue.send({ accountId: ctx.accountId, deliveryId });
  }
}

/**
 * Older messages carried a bare delivery id. Reading both shapes keeps a deploy
 * from stranding whatever was already on the queue.
 */
export function toQueuedDispatch(body: unknown, fallbackAccountId: string): QueuedDispatch {
  if (typeof body === "object" && body !== null && "deliveryId" in body) {
    const queued = body as QueuedDispatch;
    return {
      accountId: queued.accountId ?? fallbackAccountId,
      deliveryId: String(queued.deliveryId),
    };
  }
  return { accountId: fallbackAccountId, deliveryId: String(body) };
}

export class UnavailableDispatchQueue implements DispatchQueue {
  async enqueue(_ctx: Caller, _deliveryId: Ulid): Promise<void> {
    throw new Error(
      "No dispatch queue is bound. Run `mailworker deploy` to create it, or " +
        "`mailworker doctor` to see what else is missing.",
    );
  }
}

export class LoggingEventBus implements EventBus {
  constructor(private readonly queue?: Queue<QueuedEvent>) {}

  async publish(events: readonly DomainEvent[]): Promise<void> {
    for (const event of events) {
      console.log(JSON.stringify({ ...event, occurredAt: event.occurredAt.toISOString() }));
    }

    if (this.queue === undefined || events.length === 0) return;
    try {
      await this.queue.sendBatch(
        events.map((event) => ({
          body: {
            // A stable id per event, so a subscriber retried by the queue can
            // recognise the redelivery rather than counting it twice.
            id: crypto.randomUUID(),
            event: { ...event, occurredAt: event.occurredAt.toISOString() },
          },
        })),
      );
    } catch (error) {
      console.error("webhook fan-out could not be queued", error);
    }
  }
}

export interface QueuedEvent {
  readonly id: string;
  /** The event with its `Date` serialized; the consumer revives it. */
  readonly event: Record<string, unknown>;
}
