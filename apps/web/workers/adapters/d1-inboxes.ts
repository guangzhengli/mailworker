import type {
  Caller,
  EmailAddress,
  Inbox,
  InboxRepository,
  InboxSettingsUpdate,
  ListInboxesQuery,
  Page,
  Ulid,
} from "@mailworker/core";
import type { Db } from "@web/workers/adapters/d1";
import { afterCursor, pageLimit, toDate, toIsoText, toPage } from "@web/workers/adapters/d1";
import type { InboxRow } from "@web/workers/adapters/schema";
import { inboxes } from "@web/workers/adapters/schema";
import { and, asc, desc, eq, gt, isNotNull, isNull, lte, or } from "drizzle-orm";

export class D1Inboxes implements InboxRepository {
  constructor(private readonly db: Db) {}

  async findById(ctx: Caller, id: Ulid): Promise<Inbox | null> {
    const [row] = await this.db
      .select()
      .from(inboxes)
      .where(and(eq(inboxes.accountId, ctx.accountId), eq(inboxes.id, id)))
      .limit(1);
    return row === undefined ? null : toInbox(row);
  }

  async findInboundTarget(ctx: Caller, address: EmailAddress): Promise<Inbox | null> {
    return this.lookup(ctx, address, true);
  }

  async findByAddress(ctx: Caller, address: EmailAddress): Promise<Inbox | null> {
    return this.lookup(ctx, address, false);
  }

  private async lookup(
    ctx: Caller,
    address: EmailAddress,
    resolve: boolean,
  ): Promise<Inbox | null> {
    const [row] = await this.db
      .select()
      .from(inboxes)
      .where(
        and(
          eq(inboxes.accountId, ctx.accountId),
          eq(inboxes.address, address),
          isNull(inboxes.deletedAt),
        ),
      )
      .limit(1);
    if (!row) return null;
    if (resolve && row.inboundTargetId && row.kind === "persistent") {
      const target = await this.findById(ctx, row.inboundTargetId as Ulid);
      if (
        target &&
        !target.deletedAt &&
        target.kind === "persistent" &&
        target.identityId === row.identityId
      )
        return target;
    }
    return toInbox(row);
  }

  async insert(ctx: Caller, inbox: Inbox): Promise<{ stored: boolean }> {
    const inserted = await this.db
      .insert(inboxes)
      .values(toRow(ctx, inbox))
      .onConflictDoNothing()
      .returning({ id: inboxes.id });

    return { stored: inserted.length > 0 };
  }

  update(ctx: Caller, inbox: Inbox): Promise<undefined>;
  update(ctx: Caller, change: InboxSettingsUpdate): Promise<Inbox | null>;
  async update(
    ctx: Caller,
    change: Inbox | InboxSettingsUpdate,
  ): Promise<Inbox | null | undefined> {
    const where = and(eq(inboxes.accountId, ctx.accountId), eq(inboxes.id, change.id));
    if ("accountId" in change) {
      const { id: _id, accountId: _accountId, ...mutable } = toRow(ctx, change);
      await this.db.update(inboxes).set(mutable).where(where);
      return;
    }
    const { id: _id, ...settings } = change;
    const [row] = await this.db
      .update(inboxes)
      .set(settings)
      .where(and(where, isNull(inboxes.deletedAt)))
      .returning();
    return row === undefined ? null : toInbox(row);
  }

  async list(ctx: Caller, query: ListInboxesQuery): Promise<Page<Inbox>> {
    const limit = pageLimit(query);
    const rows = await this.db
      .select()
      .from(inboxes)
      .where(
        and(
          eq(inboxes.accountId, ctx.accountId),
          isNull(inboxes.deletedAt),
          query.muted === undefined ? undefined : eq(inboxes.muted, query.muted),
          query.kind === undefined ? undefined : eq(inboxes.kind, query.kind),
          query.domain === undefined ? undefined : eq(inboxes.domain, query.domain),
          query.identityId === undefined ? undefined : eq(inboxes.identityId, query.identityId),
          query.activeAt === undefined
            ? undefined
            : or(isNull(inboxes.expiresAt), gt(inboxes.expiresAt, toIsoText(query.activeAt))),
          afterCursor(inboxes.id, query),
        ),
      )
      .orderBy(query.order === "asc" ? asc(inboxes.id) : desc(inboxes.id))
      .limit(limit);
    return toPage(rows.map(toInbox), limit);
  }

  /** Oldest expiry first — the retention sweep works through the backlog in order. */
  async findExpired(ctx: Caller, expiredBefore: Date, limit: number): Promise<Inbox[]> {
    const rows = await this.db
      .select()
      .from(inboxes)
      .where(
        and(
          eq(inboxes.accountId, ctx.accountId),
          isNotNull(inboxes.expiresAt),
          lte(inboxes.expiresAt, toIsoText(expiredBefore)),
        ),
      )
      .orderBy(asc(inboxes.expiresAt))
      .limit(limit);
    return rows.map(toInbox);
  }

  async deleteById(ctx: Caller, id: Ulid): Promise<void> {
    await this.db
      .delete(inboxes)
      .where(and(eq(inboxes.accountId, ctx.accountId), eq(inboxes.id, id)));
  }
}

function toRow(ctx: Caller, inbox: Inbox): typeof inboxes.$inferInsert {
  return {
    id: inbox.id,
    // From the request-scoped context, never from the aggregate. An entity that
    // arrived carrying someone else's accountId must not be able to write there.
    accountId: ctx.accountId,
    address: inbox.address,
    localPart: inbox.localPart,
    domain: inbox.domain,
    displayName: inbox.displayName,
    kind: inbox.kind,
    muted: inbox.muted,
    identityId: inbox.identityId,
    metadata: inbox.metadata === null ? null : { ...inbox.metadata },
    expiresAt: toIsoText(inbox.expiresAt),
    deletedAt: toIsoText(inbox.deletedAt),
    createdAt: toIsoText(inbox.createdAt),
  };
}

export function toInbox(row: InboxRow): Inbox {
  return {
    id: row.id as Ulid,
    accountId: row.accountId as Inbox["accountId"],
    address: row.address as EmailAddress,
    localPart: row.localPart,
    domain: row.domain,
    displayName: row.displayName,
    kind: row.kind as Inbox["kind"],
    muted: row.muted,
    identityId: row.identityId as Ulid | null,
    metadata: row.metadata,
    expiresAt: toDate(row.expiresAt),
    deletedAt: toDate(row.deletedAt),
    createdAt: toDate(row.createdAt),
  };
}
