import type {
  Account,
  AccountId,
  AgentIdentity,
  ApiKey,
  Caller,
  Delivery,
  DeliverySource,
  DeliveryStatus,
  Direction,
  DomainRouting,
  EmailAddress,
  Inbox,
  Label,
  LabelUsage,
  Message,
  MessageNote,
  MessageSummary,
  Page,
  PageRequest,
  ProjectId,
  RfcMessageId,
  ThreadId,
  Ulid,
  WebhookSubscription,
} from "@core/domain";

export interface AccountRepository {
  findById(id: AccountId): Promise<Account | null>;
  listByProject(projectId: ProjectId): Promise<Account[]>;
  insert(account: Account): Promise<void>;
  update(account: Account): Promise<void>;
}

export interface InboxRepository {
  findInboundTarget?(ctx: Caller, address: EmailAddress): Promise<Inbox | null>;
  findById(ctx: Caller, id: Ulid): Promise<Inbox | null>;
  /** Looked up by the tag-stripped `matchKey`. */
  findByAddress(ctx: Caller, address: EmailAddress): Promise<Inbox | null>;
  insert(ctx: Caller, inbox: Inbox): Promise<{ stored: boolean }>;
  update(ctx: Caller, inbox: Inbox): Promise<void>;
  /** Update selected settings on an existing, non-deleted inbox. */
  update(ctx: Caller, change: InboxSettingsUpdate): Promise<Inbox | null>;
  list(ctx: Caller, query: ListInboxesQuery): Promise<Page<Inbox>>;
  /** Expired inboxes, oldest expiry first — drives the retention sweep. */
  findExpired(ctx: Caller, expiredBefore: Date, limit: number): Promise<Inbox[]>;
  deleteById(ctx: Caller, id: Ulid): Promise<void>;
}

export type InboxSettingsUpdate = Pick<Inbox, "id"> &
  Partial<Pick<Inbox, "muted" | "displayName">>;

export interface ListInboxesQuery extends PageRequest {
  readonly kind?: "ephemeral" | "persistent";
  readonly muted?: boolean;
  readonly domain?: string;
  /** Internal resource grant attached by the service, never a public query field. */
  readonly identityId?: Ulid;
  readonly activeAt?: Date;
}

export interface MessageRepository {
  insert(
    ctx: Caller,
    message: Message,
    options?: { readonly bodyKey?: string | null },
  ): Promise<{ stored: boolean }>;
  findById(ctx: Caller, id: Ulid): Promise<Message | null>;
  findByRfcMessageId(ctx: Caller, rfcId: RfcMessageId): Promise<Message | null>;
  findPlacement(
    ctx: Caller,
    inboxId: Ulid,
    envelopeRecipient: EmailAddress | null,
    rfcId: RfcMessageId,
  ): Promise<Message | null>;
  /**
   * Thread ids for whichever of `rfcIds` we already have. One query for the whole
   * candidate set, so `ThreadingPolicy` can stay pure.
   */
  findThreadIds(
    ctx: Caller,
    rfcIds: readonly RfcMessageId[],
    /** Inbound resolution must not borrow a same-id placement from another inbox. */
    inboxId?: Ulid,
  ): Promise<ReadonlyMap<string, ThreadId>>;
  list(ctx: Caller, query: ListMessagesQuery): Promise<Page<MessageSummary>>;
  listThread(ctx: Caller, threadId: ThreadId): Promise<Message[]>;
  updateState(ctx: Caller, ids: readonly Ulid[], change: MessageStateChange): Promise<void>;
  /** Atomically validate access, apply state and attach/detach labels by name. */
  applyChanges(
    ctx: Caller,
    ids: readonly Ulid[],
    change: MessageStateChange,
    options: MessageLabelChanges,
  ): Promise<void>;
  setSeen(ctx: Caller, id: Ulid, seen: boolean): Promise<void>;
  /** Marks every unread match received at or before `before` as read; returns their ids. */
  markAllSeen(ctx: Caller, query: ListMessagesQuery, before: Date): Promise<Ulid[]>;
  count(ctx: Caller, query: ListMessagesQuery): Promise<number>;
  /**
   * How many messages we sent from `from` to `to` since `since`.
   * Feeds `LoopBreakerPolicy.exchangesInWindow`.
   */
  countSentBetween(
    ctx: Caller,
    from: EmailAddress,
    to: EmailAddress,
    since: Date,
  ): Promise<number>;
  deleteByInbox(ctx: Caller, inboxId: Ulid): Promise<{ storageKeys: string[] }>;
}

export interface MessageStateChange {
  readonly seen?: boolean;
  readonly starred?: boolean;
  readonly archivedAt?: Date | null;
}

export interface MessageLabelChanges {
  readonly identityId: Ulid | null;
  readonly add: readonly string[];
  readonly remove: readonly string[];
  readonly now: Date;
}

export interface ListMessagesQuery extends PageRequest {
  readonly id?: Ulid;
  readonly label?: string;
  readonly starred?: boolean;
  readonly archived?: boolean;
  readonly muted?: boolean;
  readonly inboxId?: Ulid;
  readonly threadId?: ThreadId;
  readonly direction?: Direction;
  readonly from?: EmailAddress;
  readonly seen?: boolean;
  /** Full-text over subject + body. */
  readonly q?: string;
  /** Only messages with an id greater than this — used by `wait`. */
  readonly after?: Ulid;
  /** Internal resource grant attached by the service, never a public query field. */
  readonly identityId?: Ulid;
}

export interface LabelRepository {
  ensure(ctx: Caller, names: readonly string[], now: Date): Promise<Label[]>;
  findByName(ctx: Caller, name: string): Promise<Label | null>;
  findById(ctx: Caller, id: Ulid): Promise<Label | null>;
  listUsage(ctx: Caller, options: { readonly identityId?: Ulid }): Promise<LabelUsage[]>;
  rename(ctx: Caller, id: Ulid, name: string): Promise<void>;
  delete(ctx: Caller, id: Ulid): Promise<void>;
  attach(
    ctx: Caller,
    messageIds: readonly Ulid[],
    labelIds: readonly Ulid[],
    now: Date,
  ): Promise<void>;
  detach(ctx: Caller, messageIds: readonly Ulid[], labelIds: readonly Ulid[]): Promise<void>;
  countForMessage(ctx: Caller, messageId: Ulid): Promise<number>;
}

export interface NoteRepository {
  insert(ctx: Caller, note: MessageNote): Promise<void>;
  listForMessage(ctx: Caller, messageId: Ulid): Promise<MessageNote[]>;
  findById(ctx: Caller, id: Ulid): Promise<MessageNote | null>;
  delete(ctx: Caller, id: Ulid): Promise<void>;
}

export interface DeliveryRepository {
  /**
   * Persist a delivery, optionally staging its queue hand-off atomically.
   * Returns false when its idempotency key already belongs to another row.
   */
  insert(
    ctx: Caller,
    delivery: Delivery,
    options?: DeliveryInsertOptions,
  ): Promise<DeliveryInsertResult>;
  update(ctx: Caller, delivery: Delivery): Promise<void>;
  /** Attach archive provenance without overwriting a newer provider status. */
  attachMessageId(ctx: Caller, deliveryId: Ulid, messageId: Ulid, at: Date): Promise<void>;
  /** Compare-and-set used by approval so two reviewers cannot both release one send. */
  updateIfStatus(ctx: Caller, delivery: Delivery, expected: DeliveryStatus): Promise<boolean>;
  /** Approval CAS; D1's queued-status trigger stages the outbox atomically. */
  approveAndStage(ctx: Caller, delivery: Delivery): Promise<boolean>;
  findById(ctx: Caller, id: Ulid): Promise<Delivery | null>;
  findByIdempotencyKey(
    ctx: Caller,
    key: string,
    identityId?: Ulid | null,
  ): Promise<Delivery | null>;
  /** Correlates an inbound provider delivery event back to its send. */
  findByProviderMessageId(ctx: Caller, providerId: string): Promise<Delivery | null>;
  resolveAccount(providerId: string): Promise<AccountId | null>;
  list(ctx: Caller, query: ListDeliveriesQuery): Promise<Page<Delivery>>;
  countSince(ctx: Caller, identityId: Ulid | null, since: Date): Promise<number>;
  /** Marks one delivery handled, or clears that with `null`. */
  setResolution(
    ctx: Caller,
    deliveryId: Ulid,
    resolution: { readonly at: Date; readonly by: string } | null,
  ): Promise<void>;
  /** Marks every unresolved issue whose status changed at or before `upTo`; returns the count. */
  resolveIssues(ctx: Caller, input: ResolveIssuesInput): Promise<number>;
  /** Durable dispatch outbox. Queue publication may fail after D1 accepted a send. */
  /** Returns true when this call created the recovery row. */
  stageDispatch(ctx: Caller, deliveryId: Ulid, now: Date): Promise<boolean>;
  listStagedDispatches(ctx: Caller, limit: number): Promise<DispatchOutboxEntry[]>;
  unstageDispatch(ctx: Caller, deliveryId: Ulid): Promise<void>;
  /**
   * Append one provider fact. Returns false when the provider event id was
   * already recorded, which is normal for an at-least-once queue.
   */
  appendDeliveryEvent(ctx: Caller, event: DeliveryEvent): Promise<boolean>;
  claimDeliveryEvent(
    ctx: Caller,
    eventId: string,
    now: Date,
    staleBefore: Date,
  ): Promise<DeliveryEventClaim>;
  completeDeliveryEvent(ctx: Caller, eventId: string, at: Date): Promise<void>;
  releaseDeliveryEvent(ctx: Caller, eventId: string): Promise<void>;
  listDeliveryEvents(ctx: Caller, deliveryId: Ulid): Promise<DeliveryEvent[]>;
}

export type DeliveryEventClaim = "claimed" | "processed" | "busy";

export interface DeliveryInsertOptions {
  readonly stageDispatch?: boolean;
  /** Atomic reservation checked with the insert, never as a separate read. */
  readonly quota?: {
    readonly identityId: Ulid;
    readonly since: Date;
    readonly maximum: number;
  };
  readonly exchange?: {
    readonly from: EmailAddress;
    readonly recipients: readonly EmailAddress[];
    readonly since: Date;
    readonly maximum: number;
  };
}

export type DeliveryInsertResult =
  | "inserted"
  | "duplicate"
  | "quota_exceeded"
  | "exchange_limit_exceeded";

export interface DispatchOutboxEntry {
  readonly deliveryId: Ulid;
  readonly createdAt: Date;
}

export interface ResolveIssuesInput {
  readonly upTo: Date;
  readonly identityId?: Ulid;
  readonly at: Date;
  readonly by: string;
}

export interface ListDeliveriesQuery extends PageRequest {
  readonly status?: DeliveryStatus;
  readonly statusIn?: readonly DeliveryStatus[];
  readonly resolved?: boolean;
  readonly identityId?: Ulid;
  readonly source?: DeliverySource;
  readonly q?: string;
}

/** Append-only delivery event row. The timeline `mailworker status` prints. */
export interface DeliveryEvent {
  readonly id: Ulid;
  /** Cloudflare's globally unique event id; null for locally synthesized events. */
  readonly eventId: string | null;
  readonly deliveryId: Ulid | null;
  readonly providerMessageId: string | null;
  readonly recipient: EmailAddress | null;
  readonly sourceDomain: string | null;
  readonly sourceZoneId: string | null;
  readonly type: string;
  readonly terminal: boolean;
  readonly smtpCode: string | null;
  readonly smtpEnhancedCode: string | null;
  readonly smtpResponse: string | null;
  readonly bounceType: "hard" | "soft" | null;
  readonly bounceClassification: string | null;
  readonly bounceReason: string | null;
  readonly occurredAt: Date;
  /** Original provider payload, kept verbatim for forensics. */
  readonly raw: string | null;
}

export interface IdentityRepository {
  findById(ctx: Caller, id: Ulid): Promise<AgentIdentity | null>;
  findByName(ctx: Caller, name: string): Promise<AgentIdentity | null>;
  insert(ctx: Caller, identity: AgentIdentity): Promise<void>;
  list(ctx: Caller): Promise<AgentIdentity[]>;
}

export interface ApiKeyRepository {
  findByPrefix(prefix: string): Promise<ApiKey | null>;
  insert(ctx: Caller, key: ApiKey): Promise<void>;
  update(ctx: Caller, key: ApiKey): Promise<void>;
  /** Telemetry-only write; never rewrites scopes, expiry or revocation state. */
  touchLastUsed(ctx: Caller, keyId: Ulid, at: Date): Promise<void>;
  list(ctx: Caller): Promise<ApiKey[]>;
}

export interface WebhookRepository {
  insert(ctx: Caller, subscription: WebhookSubscription): Promise<void>;
  update(ctx: Caller, subscription: WebhookSubscription): Promise<void>;
  findById(ctx: Caller, id: Ulid): Promise<WebhookSubscription | null>;
  list(ctx: Caller): Promise<WebhookSubscription[]>;
  deleteById(ctx: Caller, id: Ulid): Promise<void>;
}

export interface DomainRepository {
  /** Routing config for a hostname, or null if this deployment does not own it. */
  findRouting(ctx: Caller, domain: string): Promise<DomainRouting | null>;
  list(ctx: Caller): Promise<DomainRouting[]>;
  resolveAccount(domain: string): Promise<AccountId | null>;
  insert(ctx: Caller, routing: DomainRouting): Promise<void>;
}
