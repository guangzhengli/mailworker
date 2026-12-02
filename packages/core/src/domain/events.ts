import type { DeliveryEventType, DeliveryStatus } from "@core/domain/delivery/delivery";
import type { EmailAddress } from "@core/domain/email-address";
import type { AccountId } from "@core/domain/identity/account-id";
import type { UnroutableReason } from "@core/domain/ingestion/address-resolution-policy";
import type { ThreadId } from "@core/domain/mailbox/message-id";
import type { Ulid } from "@core/domain/ulid";

interface EventBase {
  readonly accountId: AccountId;
  readonly occurredAt: Date;
}

interface DeliveryEventBase extends EventBase {
  readonly metadata: Readonly<Record<string, string>>;
}

export type DomainEvent =
  | (EventBase & {
      readonly type: "inbox.created";
      readonly inboxId: Ulid;
      readonly address: EmailAddress;
      readonly expiresAt: Date | null;
    })
  | (EventBase & {
      readonly type: "inbox.expired";
      readonly inboxId: Ulid;
      readonly address: EmailAddress;
    })
  | (EventBase & {
      readonly type: "message.received";
      readonly messageId: Ulid;
      readonly inboxId: Ulid;
      readonly threadId: ThreadId;
      readonly from: EmailAddress | null;
      readonly subject: string;
      readonly trusted: boolean;
    })
  | (EventBase & {
      readonly type: "message.duplicate";
      readonly rfcMessageId: string;
      readonly inboxId: Ulid;
    })
  | (EventBase & {
      readonly type: "message.unroutable";
      readonly recipient: EmailAddress;
      readonly reason: UnroutableReason;
    })
  | (DeliveryEventBase & {
      readonly type: "delivery.queued";
      readonly deliveryId: Ulid;
      readonly recipients: readonly EmailAddress[];
    })
  | (DeliveryEventBase & {
      readonly type: "delivery.approval_requested";
      readonly deliveryId: Ulid;
      readonly reason: string;
    })
  | (DeliveryEventBase & {
      readonly type: "delivery.rejected";
      readonly deliveryId: Ulid | null;
      readonly reason: string;
      readonly code: string;
    })
  | (DeliveryEventBase & {
      readonly type: "delivery.dispatched";
      readonly deliveryId: Ulid;
      readonly providerMessageId: string | null;
    })
  | (DeliveryEventBase & {
      readonly type: "delivery.status_changed";
      readonly deliveryId: Ulid;
      readonly from: DeliveryStatus;
      readonly to: DeliveryStatus;
      readonly deliveryEvent: DeliveryEventType | null;
      readonly recipient: EmailAddress | null;
    })
  | (EventBase & {
      readonly type: "suppression.added";
      readonly address: EmailAddress;
      readonly reason: string;
    });

export type DomainEventType = DomainEvent["type"];

export function eventsOfType<T extends DomainEventType>(
  events: readonly DomainEvent[],
  type: T,
): Extract<DomainEvent, { type: T }>[] {
  return events.filter(
    (event): event is Extract<DomainEvent, { type: T }> => event.type === type,
  );
}
