import {
  durationMs,
  emailAddress,
  metadata,
  pageQuery,
  queryBool,
  toIso,
} from "@contract/primitives";
import type { CreateInboxRequest, Inbox } from "@mailworker/core";
import { z } from "zod";

/** `+` is excluded on purpose: it separates the tag, so it cannot be part of a name. */
const localPart = z
  .string()
  .min(1)
  .max(32)
  .regex(
    /^[a-z0-9][a-z0-9._-]*$/,
    "Must be lowercase alphanumeric, optionally with dashes, dots or underscores.",
  );

export const createInboxBody = z
  .strictObject({
    /** Full address. Mutually exclusive with `localPart` and `prefix`. */
    address: z.string().optional(),
    /** Use `<localPart>@<domain>` verbatim — no random suffix. */
    localPart: localPart.optional(),
    /** Generate `<prefix>-<random>@<domain>`. */
    prefix: localPart.optional(),
    /** Required only when this deployment serves more than one domain. */
    domain: z.string().optional(),
    kind: z.enum(["ephemeral", "persistent"]).optional(),
    muted: z.boolean().optional(),
    ttl: durationMs.optional(),
    displayName: z.string().max(255).optional(),
    identity: z.string().optional(),
    metadata: metadata.optional(),
  })
  .transform(
    (input): CreateInboxRequest => ({
      ...(input.address === undefined ? {} : { address: input.address }),
      ...(input.localPart === undefined ? {} : { localPart: input.localPart }),
      ...(input.prefix === undefined ? {} : { prefix: input.prefix }),
      ...(input.domain === undefined ? {} : { domain: input.domain }),
      ...(input.muted === undefined ? {} : { muted: input.muted }),
      ...(input.kind === undefined ? {} : { kind: input.kind }),
      ...(input.ttl === undefined ? {} : { ttlMs: input.ttl }),
      ...(input.displayName === undefined ? {} : { displayName: input.displayName }),
      ...(input.identity === undefined ? {} : { identityName: input.identity }),
      ...(input.metadata === undefined ? {} : { metadata: input.metadata }),
    }),
  );

export const updateInboxBody = z
  .strictObject({
    muted: z.boolean().optional(),
    displayName: z.string().max(255).nullable().optional(),
  })
  .refine(({ muted, displayName }) => muted !== undefined || displayName !== undefined, {
    message: "Pass at least one inbox change.",
  });

export type UpdateInboxBody = z.infer<typeof updateInboxBody>;

export const listInboxesQuery = pageQuery.extend({
  kind: z.enum(["ephemeral", "persistent"]).optional(),
  domain: z.string().optional(),
  muted: queryBool.optional(),
  includeExpired: queryBool.optional(),
});

export type ListInboxesQuery = z.infer<typeof listInboxesQuery>;

export const inboxDto = z.object({
  id: z.string(),
  address: z.string(),
  localPart: z.string(),
  domain: z.string(),
  displayName: z.string().nullable(),
  kind: z.enum(["ephemeral", "persistent"]),
  /** Defaulted so a newer client still parses a Worker that predates muting. */
  muted: z.boolean().default(false),
  identityId: z.string().nullable(),
  metadata: z.record(z.string(), z.string()).nullable(),
  expiresAt: z.string().nullable(),
  createdAt: z.string(),
});

export type InboxDto = z.infer<typeof inboxDto>;

export function toInboxDto(inbox: Inbox): InboxDto {
  return {
    id: inbox.id,
    address: inbox.address,
    localPart: inbox.localPart,
    domain: inbox.domain,
    displayName: inbox.displayName,
    kind: inbox.kind,
    muted: inbox.muted,
    identityId: inbox.identityId,
    metadata: inbox.metadata === null ? null : { ...inbox.metadata },
    expiresAt: toIso(inbox.expiresAt),
    createdAt: toIso(inbox.createdAt),
  };
}

/** `GET /v1/suppressions` and friends. Small enough to live beside the inbox. */
export const suppressionDto = z.object({
  address: z.string(),
  reason: z.enum(["hard_bounce", "soft_bounce", "complaint", "manual"]),
  source: z.enum(["cf_sync", "local"]),
  createdAt: z.string(),
});

export type SuppressionDto = z.infer<typeof suppressionDto>;

export const addSuppressionBody = z.strictObject({
  address: emailAddress,
  reason: z.enum(["hard_bounce", "soft_bounce", "complaint", "manual"]).optional(),
});

export type AddSuppressionBody = z.infer<typeof addSuppressionBody>;
