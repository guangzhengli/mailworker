import type { AccountId, AccountMode, Scope, Ulid } from "@core/domain";
import {
  Account,
  AgentIdentity,
  ApiKey,
  ApiKeyToken,
  Caller,
  DomainError,
  invalidArgument,
  notFound,
} from "@core/domain";
import type {
  AccountRepository,
  ApiKeyRepository,
  Clock,
  DomainRepository,
  IdentityRepository,
  IdGenerator,
  Secrets,
} from "@core/domain/ports";

export interface IdentityDeps {
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly secrets: Secrets;
  readonly identities: IdentityRepository;
  readonly apiKeys: ApiKeyRepository;
  readonly accounts: AccountRepository;
  readonly domains: DomainRepository;
}

export interface CreateEnvironmentRequest {
  readonly env: string;
  readonly name?: string;
  readonly mode: AccountMode;
  /**
   * The hostname this environment receives on. Without one it can hold no
   * inboxes at all, because an address needs a domain this environment owns.
   */
  readonly domain?: string;
  readonly testRecipients?: readonly string[];
}

export interface UpdateEnvironmentRequest {
  readonly testRecipients?: readonly string[];
}

export interface CreateIdentityRequest {
  readonly name: string;
  readonly sendAs?: string | null;
  readonly recipientAllowlist?: readonly string[] | null;
  readonly dailySendQuota?: number | null;
  readonly requireApproval?: boolean;
  readonly managed?: boolean;
}

export interface CreateKeyRequest {
  readonly name: string;
  readonly scopes: readonly Scope[];
  readonly identityName?: string;
  readonly expiresAt?: Date | null;
}

export interface MintedKey {
  readonly key: ApiKey;
  readonly token: string;
}

// Eight bytes keeps the indexed public head collision-resistant even for large
// installations; the parser still accepts legacy three-byte heads.
const PUBLIC_ID_BYTES = 8;
const SECRET_BYTES = 24;

export const CONSOLE_IDENTITY = "console";

export function createIdentityService(deps: IdentityDeps) {
  return {
    async listEnvironments(ctx: Caller): Promise<Account[]> {
      Caller.require(ctx, "admin");
      return await deps.accounts.listByProject(ctx.projectId);
    },

    async updateEnvironment(
      ctx: Caller,
      id: AccountId,
      input: UpdateEnvironmentRequest,
    ): Promise<Account> {
      Caller.require(ctx, "admin");
      const account = await deps.accounts.findById(id);
      if (account === null || account.projectId !== ctx.projectId) {
        throw notFound("environment_not_found", `No environment ${id}.`, { id });
      }
      const updated: Account = {
        ...account,
        ...(input.testRecipients === undefined
          ? {}
          : { testRecipients: Account.parseTestRecipients(input.testRecipients) }),
      };
      await deps.accounts.update(updated);
      return updated;
    },

    async createEnvironment(ctx: Caller, input: CreateEnvironmentRequest): Promise<Account> {
      Caller.require(ctx, "admin");

      const existing = await deps.accounts.listByProject(ctx.projectId);
      if (existing.some((account) => account.env === input.env)) {
        throw new DomainError("invalid_argument", `An environment named ${input.env} exists.`, {
          env: input.env,
        });
      }

      const account = Account.create({
        id: `${ctx.projectId}-${input.env}` as AccountId,
        projectId: ctx.projectId,
        env: input.env,
        name: input.name ?? input.env,
        mode: input.mode,
        ...(input.testRecipients === undefined ? {} : { testRecipients: input.testRecipients }),
        now: deps.clock.now(),
      });

      if (input.domain !== undefined) {
        const owner = await deps.domains.resolveAccount(input.domain);
        if (owner !== null) {
          throw new DomainError(
            "invalid_argument",
            `${input.domain} already receives mail for environment ${owner}. ` +
              "Give each environment its own hostname, e.g. dev.mail.example.com.",
            { domain: input.domain, owner },
          );
        }
      }

      await deps.accounts.insert(account);

      if (input.domain !== undefined) {
        await deps.domains.insert(
          { ...ctx, accountId: account.id, mode: account.mode },
          {
            domain: input.domain.toLowerCase(),
            catchAllMode: "reject",
            catchAllInboxId: null,
            autocreatePattern: null,
            sendingStatus: account.mode === "test" ? "verified" : "unverified",
            dkimSelector: null,
          },
        );
      }

      return account;
    },

    async createIdentity(ctx: Caller, input: CreateIdentityRequest): Promise<AgentIdentity> {
      Caller.require(ctx, "admin");

      const existing = await deps.identities.findByName(ctx, input.name);
      if (existing !== null) {
        throw new DomainError("invalid_argument", `An identity named ${input.name} exists.`, {
          name: input.name,
        });
      }

      const identity = AgentIdentity.create({
        id: deps.ids.ulid(),
        accountId: ctx.accountId,
        name: input.name,
        now: deps.clock.now(),
        ...(input.sendAs === undefined ? {} : { sendAs: input.sendAs }),
        ...(input.recipientAllowlist === undefined
          ? {}
          : { recipientAllowlist: input.recipientAllowlist }),
        ...(input.dailySendQuota === undefined ? {} : { dailySendQuota: input.dailySendQuota }),
        ...(input.requireApproval === undefined
          ? {}
          : { requireApproval: input.requireApproval }),
        ...(input.managed === undefined ? {} : { managed: input.managed }),
      });

      await deps.identities.insert(ctx, identity);
      return identity;
    },

    async listIdentities(ctx: Caller): Promise<AgentIdentity[]> {
      Caller.require(ctx, "admin");
      return await deps.identities.list(ctx);
    },

    async ensureConsoleIdentity(ctx: Caller): Promise<AgentIdentity> {
      Caller.require(ctx, "admin");

      const existing = await deps.identities.findByName(ctx, CONSOLE_IDENTITY);
      if (existing !== null) return existing;

      const identity = AgentIdentity.create({
        id: deps.ids.ulid(),
        accountId: ctx.accountId,
        name: CONSOLE_IDENTITY,
        now: deps.clock.now(),
        managed: true,
      });

      await deps.identities.insert(ctx, identity);
      return identity;
    },

    async createKey(ctx: Caller, input: CreateKeyRequest): Promise<MintedKey> {
      Caller.require(ctx, "admin");

      if (input.scopes.includes("admin") && input.identityName !== undefined) {
        throw invalidArgument(
          "An admin key cannot be bound to an agent identity: it could raise its own limits.",
        );
      }
      if (input.scopes.includes("message:approve") && input.identityName !== undefined) {
        throw invalidArgument(
          "An approval key cannot be bound to the identity whose sends it could release.",
        );
      }

      let identityId: Ulid | null = null;
      if (input.identityName !== undefined) {
        const identity = await deps.identities.findByName(ctx, input.identityName);
        if (identity === null) {
          throw notFound(
            "identity_not_found",
            `No agent identity named ${input.identityName}.`,
            {
              identityName: input.identityName,
            },
          );
        }
        identityId = identity.id;
      }

      // The prefix names the environment, so pasting a development key into a
      // production shell is visible rather than merely rejected.
      const keyPrefix = Account.keyPrefix(ctx.mode);
      const publicId = deps.secrets.generate(PUBLIC_ID_BYTES);
      const secret = deps.secrets.generate(SECRET_BYTES);
      const key = ApiKey.create({
        id: deps.ids.ulid(),
        accountId: ctx.accountId,
        name: input.name,
        prefix: `${keyPrefix}_${publicId}`,
        hash: await deps.secrets.hash(secret),
        scopes: input.scopes,
        now: deps.clock.now(),
        identityId,
        ...(input.expiresAt === undefined ? {} : { expiresAt: input.expiresAt }),
      });

      await deps.apiKeys.insert(ctx, key);
      return { key, token: ApiKeyToken.format(keyPrefix, publicId, secret) };
    },

    async listKeys(ctx: Caller): Promise<ApiKey[]> {
      Caller.require(ctx, "admin");
      return await deps.apiKeys.list(ctx);
    },

    async revokeKey(ctx: Caller, keyId: Ulid): Promise<ApiKey> {
      Caller.require(ctx, "admin");

      const keys = await deps.apiKeys.list(ctx);
      const key = keys.find((candidate) => candidate.id === keyId);
      if (key === undefined) {
        throw notFound("api_key_not_found", `No API key ${keyId}.`, { keyId });
      }

      const revoked = ApiKey.revoke(key, deps.clock.now());
      await deps.apiKeys.update(ctx, revoked);
      return revoked;
    },
  };
}

export type IdentityService = ReturnType<typeof createIdentityService>;
