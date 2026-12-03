import { scope, toIso } from "@contract/primitives";
import type { Account, AgentIdentity, ApiKey, WebhookSubscription } from "@mailworker/core";
import { z } from "zod";

export const createEnvironmentBody = z.strictObject({
  env: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,31}$/, "lowercase alphanumeric with - or _"),
  name: z.string().optional(),
  mode: z.enum(["live", "test"]),
  /** The hostname it receives on. One environment per hostname. */
  domain: z.string().optional(),
  /** Test only: addresses or `*@domain` patterns that really receive mail. */
  testRecipients: z.array(z.string()).optional(),
});

export const updateEnvironmentBody = z.strictObject({
  testRecipients: z.array(z.string()).optional(),
});

export const environmentDto = z.object({
  id: z.string(),
  projectId: z.string(),
  env: z.string(),
  name: z.string(),
  mode: z.enum(["live", "test"]),
  testRecipients: z.array(z.string()),
  createdAt: z.string(),
});

export type CreateEnvironmentBody = z.infer<typeof createEnvironmentBody>;
export type UpdateEnvironmentBody = z.infer<typeof updateEnvironmentBody>;
export type EnvironmentDto = z.infer<typeof environmentDto>;

export function toEnvironmentDto(account: Account): EnvironmentDto {
  return {
    id: account.id,
    projectId: account.projectId,
    env: account.env,
    name: account.name,
    mode: account.mode,
    testRecipients: [...account.testRecipients],
    createdAt: toIso(account.createdAt),
  };
}

export const createIdentityBody = z.strictObject({
  name: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/, "lowercase alphanumeric with - or _"),
  sendAs: z.string().nullish(),
  recipientAllowlist: z.array(z.string()).nullish(),
  dailySendQuota: z.number().int().nonnegative().nullish(),
  requireApproval: z.boolean().optional(),
});

export const agentIdentityDto = z.object({
  id: z.string(),
  name: z.string(),
  sendAs: z.string().nullable(),
  recipientAllowlist: z.array(z.string()).nullable(),
  dailySendQuota: z.number().int().nullable(),
  requireApproval: z.boolean(),
  createdAt: z.string(),
});

export type AgentIdentityDto = z.infer<typeof agentIdentityDto>;

export function toAgentIdentityDto(identity: AgentIdentity): AgentIdentityDto {
  return {
    id: identity.id,
    name: identity.name,
    sendAs: identity.sendAs,
    recipientAllowlist:
      identity.recipientAllowlist === null ? null : [...identity.recipientAllowlist],
    dailySendQuota: identity.dailySendQuota,
    requireApproval: identity.requireApproval,
    createdAt: toIso(identity.createdAt),
  };
}

export const createKeyBody = z.strictObject({
  name: z.string().min(1).max(255),
  scopes: z.array(scope).min(1),
  /** Bind to an identity, so `SendPolicy` has something to meter. */
  identityName: z.string().optional(),
  expiresAt: z.iso.datetime().optional(),
});

export const apiKeyDto = z.object({
  id: z.string(),
  name: z.string(),
  /** The public head, e.g. `mw_live_8fa2c1`. Safe to log; identifies the key. */
  prefix: z.string(),
  scopes: z.array(z.string()),
  identityId: z.string().nullable(),
  lastUsedAt: z.string().nullable(),
  expiresAt: z.string().nullable(),
  revokedAt: z.string().nullable(),
  createdAt: z.string(),
});

export type ApiKeyDto = z.infer<typeof apiKeyDto>;

export function toApiKeyDto(key: ApiKey): ApiKeyDto {
  return {
    id: key.id,
    name: key.name,
    prefix: key.prefix,
    scopes: [...key.scopes],
    identityId: key.identityId,
    lastUsedAt: toIso(key.lastUsedAt),
    expiresAt: toIso(key.expiresAt),
    revokedAt: toIso(key.revokedAt),
    createdAt: toIso(key.createdAt),
  };
}

export const createWebhookBody = z.strictObject({
  url: z.url(),
  events: z.array(z.string()).optional(),
});

export const webhookDto = z.object({
  id: z.string(),
  url: z.string(),
  events: z.array(z.string()),
  enabled: z.boolean(),
  createdAt: z.string(),
});

export type WebhookDto = z.infer<typeof webhookDto>;

/** `secret` is absent. It is returned once, at creation, and never listed. */
export function toWebhookDto(subscription: WebhookSubscription): WebhookDto {
  return {
    id: subscription.id,
    url: subscription.url,
    events: [...subscription.events],
    enabled: subscription.enabled,
    createdAt: toIso(subscription.createdAt),
  };
}
