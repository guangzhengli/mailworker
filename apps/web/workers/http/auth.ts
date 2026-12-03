import type { Account, AccountId, Caller } from "@mailworker/core";
import { ApiKey, ApiKeyToken, DomainError } from "@mailworker/core";
import { WebCryptoSecrets } from "@web/workers/adapters";
import type { Container } from "@web/workers/container";

const secrets = new WebCryptoSecrets();
const KEY_TOUCH_INTERVAL_MS = 5 * 60 * 1000;

export async function authenticate(
  container: Container,
  env: Env,
  header: string | undefined,
  now: Date,
  targetAccountId?: AccountId | undefined,
): Promise<Caller> {
  const token = bearer(header);
  if (token === null) {
    throw new DomainError("unauthorized", "Send a bearer token in the Authorization header.");
  }
  return await callerForToken(container, env, token, now, targetAccountId);
}

export async function callerForToken(
  container: Container,
  env: Env,
  token: string,
  now: Date,
  targetAccountId?: AccountId | undefined,
): Promise<Caller> {
  const admin = env.MAILWORKER_ADMIN_KEY;
  if (admin !== undefined && admin.length > 0 && (await constantTimeEqual(token, admin))) {
    const account = await resolveAccount(container, container.defaultAccountId);
    return await inTargetEnvironment(
      container,
      {
        accountId: account.id,
        projectId: account.projectId,
        mode: account.mode,
        identityId: null,
        scopes: ["admin"],
        subject: "key:bootstrap",
      },
      targetAccountId,
    );
  }

  const split = ApiKeyToken.split(token);
  if (split === null) {
    throw new DomainError("unauthorized", "That is not a valid API key.");
  }

  const key = await container.apiKeys.findByPrefix(split.prefix);
  // Same answer for "no such key" and "wrong secret". Distinguishing them would
  // turn the prefix into an oracle for which keys exist.
  if (key === null || !(await secrets.verify(split.secret, key.hash))) {
    throw new DomainError("unauthorized", "That is not a valid API key.");
  }
  if (!ApiKey.isUsable(key, now)) {
    throw new DomainError("unauthorized", "That API key has been revoked or has expired.");
  }

  const account = await resolveAccount(container, key.accountId);
  const caller: Caller = {
    accountId: account.id,
    projectId: account.projectId,
    mode: account.mode,
    identityId: key.identityId,
    scopes: key.scopes,
    subject: `key:${key.prefix}`,
  };

  if (
    key.lastUsedAt === null ||
    now.getTime() - key.lastUsedAt.getTime() >= KEY_TOUCH_INTERVAL_MS
  ) {
    // Telemetry must never block a valid request, and it must not race a revoke
    // by rewriting the full key row from this stale authentication snapshot.
    try {
      await container.apiKeys.touchLastUsed(caller, key.id, now);
    } catch (error) {
      console.error("API key last-used timestamp could not be recorded", error);
    }
  }

  return await inTargetEnvironment(container, caller, targetAccountId);
}

async function inTargetEnvironment(
  container: Container,
  caller: Caller,
  targetAccountId: AccountId | undefined,
): Promise<Caller> {
  if (targetAccountId === undefined || targetAccountId === caller.accountId) return caller;

  if (!caller.scopes.includes("admin")) {
    throw new DomainError("forbidden", "This credential is bound to a single environment.", {
      required: "admin",
    });
  }

  const target = await container.accounts.findById(targetAccountId);
  if (target === null || target.projectId !== caller.projectId) {
    throw new DomainError("environment_not_found", `No environment ${targetAccountId}.`, {
      accountId: targetAccountId,
    });
  }

  return { ...caller, accountId: target.id, mode: target.mode };
}

async function resolveAccount(container: Container, accountId: AccountId): Promise<Account> {
  const account = await container.accounts.findById(accountId);
  if (account !== null) return account;
  return {
    id: accountId,
    projectId: container.projectId,
    env: "production",
    name: "production",
    mode: "live",
    testRecipients: [],
    createdAt: new Date(0),
  };
}

function bearer(header: string | undefined): string | null {
  if (header === undefined) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match === null ? null : match[1]!.trim();
}

/** Digest comparison, so timing does not depend on how many characters matched. */
async function constantTimeEqual(a: string, b: string): Promise<boolean> {
  return await secrets.verify(a, await secrets.hash(b));
}
