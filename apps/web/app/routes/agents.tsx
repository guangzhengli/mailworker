import type { Scope } from "@mailworker/core";
import { Ulid } from "@mailworker/core";
import { can, page } from "@web/app/auth";
import { Button } from "@web/app/components/ui/button";
import { Checkbox } from "@web/app/components/ui/checkbox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@web/app/components/ui/dialog";
import { Input } from "@web/app/components/ui/input";
import { Label } from "@web/app/components/ui/label";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@web/app/components/ui/table";
import { localeFromMatches, translator } from "@web/app/i18n";
import { cn } from "@web/app/lib/utils";
import {
  Callout,
  COLUMN,
  Empty,
  ListCard,
  Mono,
  PageHeader,
  Relative,
  RowActions,
  ScopeLabel,
  Tag,
} from "@web/app/ui";
import { BotIcon, KeyRoundIcon, PlusIcon, SendIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Form, useNavigation } from "react-router";
import { toast } from "sonner";
import { useTranslations } from "use-intl";
import type { Route } from "./+types/agents";

export const meta: Route.MetaFunction = ({ matches }) => [
  { title: translator(localeFromMatches(matches))("agents.pageTitle") },
];

const AGENT_SCOPES: readonly Scope[] = [
  "inbox:write",
  "message:read",
  "message:send",
  "inbox:read",
];

export async function loader({ context, request }: Route.LoaderArgs) {
  return await page(context, request, async ({ caller, services, container }) => {
    if (!can(caller, "admin")) {
      return { admin: false as const, agents: [], env: caller.accountId };
    }

    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [identities, keys, pulse] = await Promise.all([
      services.identity.listIdentities(caller),
      services.identity.listKeys(caller),
      container.dashboard.agentPulse(caller, since, 500),
    ]);
    const usage = new Map(pulse.map((agent) => [agent.id, agent]));

    return {
      admin: true as const,
      env: caller.accountId,
      agents: identities.map((identity) => ({
        id: identity.id,
        name: identity.name,
        managed: identity.managed,
        recipientAllowlist: identity.recipientAllowlist,
        dailySendQuota: identity.dailySendQuota,
        requireApproval: identity.requireApproval,
        sent24h: usage.get(identity.id)?.quotaUsed ?? 0,
        problems24h: usage.get(identity.id)?.problems ?? 0,
        lastActivityAt: usage.get(identity.id)?.lastActivityAt ?? null,
        keys: keys
          .filter((key) => key.identityId === identity.id)
          .map((key) => ({
            id: key.id,
            name: key.name,
            prefix: key.prefix,
            revoked: key.revokedAt !== null,
            lastUsedAt: key.lastUsedAt,
          })),
      })),
    };
  });
}

export async function action({ context, request }: Route.ActionArgs) {
  return await page(context, request, async ({ caller, services }) => {
    const form = await request.formData();
    const intent = String(form.get("intent") ?? "");

    if (intent === "revoke") {
      await services.identity.revokeKey(caller, Ulid.parse(String(form.get("keyId"))));
      return { created: null, minted: null };
    }

    if (intent === "key") {
      const identityName = String(form.get("identityName") ?? "");
      const scopes = AGENT_SCOPES.filter((scope) => form.get(`scope:${scope}`) === "on");
      const minted = await services.identity.createKey(caller, {
        name: identityName,
        identityName,
        // `message:read` alone is a key that can do nothing useful; it is also
        // the safe floor if someone unticks everything.
        scopes: scopes.length === 0 ? ["message:read"] : scopes,
      });
      return { created: null, minted: minted.token };
    }

    const allowlist = String(form.get("allowlist") ?? "")
      .split(",")
      .map((glob) => glob.trim())
      .filter((glob) => glob !== "");
    const quota = Number(form.get("quota") ?? 0);

    const identity = await services.identity.createIdentity(caller, {
      name: String(form.get("name") ?? ""),
      ...(allowlist.length === 0 ? {} : { recipientAllowlist: allowlist }),
      ...(Number.isFinite(quota) && quota > 0 ? { dailySendQuota: quota } : {}),
      requireApproval: form.get("requireApproval") === "on",
    });

    return { created: identity.name, minted: null };
  });
}

function MintedKeyDialog({ token, onClose }: { token: string; onClose: () => void }) {
  const t = useTranslations();

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("agents.mintedTitle")}</DialogTitle>
          <DialogDescription>{t("agents.mintedDescription")}</DialogDescription>
        </DialogHeader>
        <Mono className="block w-full break-all rounded-control bg-muted px-3 py-2 text-sm">
          {token}
        </Mono>
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              navigator.clipboard
                .writeText(token)
                .then(() => toast.success(t("agents.copied")))
                .catch(() => toast.error(t("agents.copyFailed")));
            }}
          >
            {t("agents.copy")}
          </Button>
          <Button onClick={onClose}>{t("agents.done")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type AgentRow = Extract<Route.ComponentProps["loaderData"], { admin: true }>["agents"][number];

function NewAgentDialog({ busy }: { busy: boolean }) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" />}>
        <PlusIcon />
        {t("agents.create")}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("agents.create")}</DialogTitle>
          <DialogDescription>{t("agents.createDescription")}</DialogDescription>
        </DialogHeader>
        <Form method="post" className="flex flex-col gap-4" onSubmit={() => setOpen(false)}>
          <div className="flex flex-col gap-2">
            <Label htmlFor="name">{t("agents.nameLabel")}</Label>
            <Input
              id="name"
              name="name"
              required
              autoFocus
              placeholder={t("agents.namePlaceholder")}
              className="font-mono"
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="allowlist">{t("agents.allowlistLabel")}</Label>
            <Input
              id="allowlist"
              name="allowlist"
              placeholder={t("agents.allowlistPlaceholder")}
              className="font-mono"
            />
            <span className="text-xs text-hint">{t("agents.allowlistHint")}</span>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="quota">{t("agents.quotaLabel")}</Label>
            <Input
              id="quota"
              name="quota"
              type="number"
              min={1}
              placeholder={t("agents.quotaPlaceholder")}
              className="w-32 tabular-nums"
            />
          </div>
          <div className="flex items-center gap-2">
            <Checkbox id="requireApproval" name="requireApproval" />
            <Label htmlFor="requireApproval" className="font-normal">
              {t("agents.requireApproval")}
            </Label>
          </div>
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {t("common.cancel")}
            </DialogClose>
            <Button type="submit" disabled={busy}>
              {t("agents.create")}
            </Button>
          </DialogFooter>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

function KeysDialog({
  agent,
  open,
  onOpenChange,
  busy,
}: {
  agent: AgentRow;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  busy: boolean;
}) {
  const t = useTranslations();
  const [revoking, setRevoking] = useState<string | null>(null);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-mono">{agent.name}</DialogTitle>
          <DialogDescription>
            {agent.managed
              ? t.rich("agents.managed", { mono: (chunks) => <Mono>{chunks}</Mono> })
              : t("agents.keysDescription")}
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col divide-y divide-border rounded-control border border-border">
          {agent.keys.length === 0 ? (
            <p className="m-0 px-3 py-3 text-sm text-hint">{t("agents.noKeys")}</p>
          ) : (
            agent.keys.map((key) => (
              <div key={key.id} className="flex items-center gap-3 px-3 py-2.5">
                <Mono className="text-sm text-title">{key.prefix}…</Mono>
                <span className="min-w-0 flex-1 truncate text-sm text-hint">
                  {key.revoked ? (
                    t("agents.revoked")
                  ) : key.lastUsedAt === null ? (
                    t("agents.neverUsed")
                  ) : (
                    <Relative
                      value={key.lastUsedAt}
                      className="text-hint"
                      label={(time) => t("agents.lastUsedAt", { time })}
                    />
                  )}
                </span>
                {!key.revoked &&
                  (revoking === key.id ? (
                    <Form method="post" className="flex items-center gap-1">
                      <input type="hidden" name="intent" value="revoke" />
                      <input type="hidden" name="keyId" value={key.id} />
                      <Button
                        type="button"
                        variant="ghost"
                        size="xs"
                        onClick={() => setRevoking(null)}
                      >
                        {t("common.cancel")}
                      </Button>
                      <Button type="submit" variant="destructive" size="xs" disabled={busy}>
                        {t("agents.revokeConfirm")}
                      </Button>
                    </Form>
                  ) : (
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      className="text-hint hover:text-danger"
                      onClick={() => setRevoking(key.id)}
                    >
                      {t("agents.revoke")}
                    </Button>
                  ))}
              </div>
            ))
          )}
        </div>

        {!agent.managed && (
          <Form method="post" className="flex flex-col gap-3">
            <input type="hidden" name="intent" value="key" />
            <input type="hidden" name="identityName" value={agent.name} />
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium text-title">{t("agents.newKeyScopes")}</span>
              <div className="grid grid-cols-2 gap-2">
                {AGENT_SCOPES.map((scope) => (
                  <div key={scope} className="flex items-center gap-2">
                    <Checkbox
                      id={`${agent.id}:${scope}`}
                      name={`scope:${scope}`}
                      defaultChecked
                    />
                    <Label htmlFor={`${agent.id}:${scope}`} className="font-normal">
                      <ScopeLabel scope={scope} />
                    </Label>
                  </div>
                ))}
              </div>
              <span className="text-xs text-hint">{t("agents.scopeNote")}</span>
            </div>
            <DialogFooter>
              <Button type="submit" disabled={busy}>
                {t("agents.newKey")}
              </Button>
            </DialogFooter>
          </Form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function AgentListRow({ agent, busy }: { agent: AgentRow; busy: boolean }) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const activeKeys = agent.keys.filter((key) => !key.revoked).length;
  const policy = [
    agent.recipientAllowlist === null
      ? t("agents.sendsToAnyone")
      : agent.recipientAllowlist.length === 0
        ? t("agents.sendsToNobody")
        : t("agents.sendsTo", { list: agent.recipientAllowlist.join(", ") }),
    agent.dailySendQuota === null
      ? t("agents.noDailyLimit")
      : t("agents.dailyLimit", { quota: agent.dailySendQuota }),
  ].join(" · ");

  return (
    <TableRow>
      <TableCell className={COLUMN.primary}>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="group block w-full min-w-0 text-left"
        >
          <span className="flex items-center gap-2">
            <span className="truncate font-mono font-medium text-title group-hover:text-primary group-hover:underline">
              {agent.name}
            </span>
            {agent.managed && <Tag tone="info">{t("agents.managedTag")}</Tag>}
            {agent.requireApproval && <Tag tone="warning">{t("agents.approvalRequired")}</Tag>}
          </span>
          <span className="mt-0.5 block truncate text-sm text-hint">{policy}</span>
        </button>
        <KeysDialog agent={agent} open={open} onOpenChange={setOpen} busy={busy} />
      </TableCell>
      <TableCell className={cn(COLUMN.fit, "text-right tabular-nums")}>
        {agent.dailySendQuota === null ? (
          <span className="text-body">{agent.sent24h}</span>
        ) : (
          <span className="text-body">
            {agent.sent24h}
            <span className="text-hint"> / {agent.dailySendQuota}</span>
          </span>
        )}
        {agent.problems24h > 0 && (
          <Tag tone="danger" className="ml-2">
            {t("agents.problems", { count: agent.problems24h })}
          </Tag>
        )}
      </TableCell>
      <TableCell className={COLUMN.fit}>
        <span className={activeKeys === 0 ? "text-hint" : "text-body"}>
          {t("agents.keyCount", { count: activeKeys })}
        </span>
      </TableCell>
      <TableCell className={cn(COLUMN.fit, "text-right")}>
        <Relative value={agent.lastActivityAt} />
      </TableCell>
      <TableCell className={COLUMN.fit}>
        <RowActions
          label={t("agents.actions", { name: agent.name })}
          actions={[
            {
              label: agent.managed ? t("agents.viewKeys") : t("agents.manageKeys"),
              icon: <KeyRoundIcon />,
              onSelect: () => setOpen(true),
            },
            {
              label: t("agents.viewSends"),
              icon: <SendIcon />,
              to: `/deliveries?agent=${agent.id}`,
            },
          ]}
        />
      </TableCell>
    </TableRow>
  );
}

export default function Agents({ loaderData, actionData }: Route.ComponentProps) {
  const busy = useNavigation().state !== "idle";
  const t = useTranslations();
  const [dismissed, setDismissed] = useState<string | null>(null);
  const created = actionData?.created ?? null;
  const minted = actionData?.minted ?? null;

  useEffect(() => {
    if (created !== null) toast.success(t("agents.created", { name: created }));
  }, [created, t]);

  if (!loaderData.admin) {
    return (
      <>
        <PageHeader title={t("agents.title")} description={t("agents.description")} />
        <Callout tone="warning">{t("agents.adminOnly")}</Callout>
      </>
    );
  }

  return (
    <>
      <PageHeader title={t("agents.title")} description={t("agents.description")}>
        <NewAgentDialog busy={busy} />
      </PageHeader>

      {minted !== null && minted !== dismissed && (
        <MintedKeyDialog token={minted} onClose={() => setDismissed(minted)} />
      )}

      <ListCard>
        {loaderData.agents.length === 0 ? (
          <Empty icon={<BotIcon />}>{t("agents.empty")}</Empty>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className={COLUMN.primary}>{t("field.agent")}</TableHead>
                <TableHead className={cn(COLUMN.fit, "text-right")}>
                  {t("agents.sent24h")}
                </TableHead>
                <TableHead className={COLUMN.fit}>{t("agents.keys")}</TableHead>
                <TableHead className={cn(COLUMN.fit, "text-right")}>
                  {t("agents.lastActive")}
                </TableHead>
                <TableHead className={COLUMN.fit} />
              </TableRow>
            </TableHeader>
            <TableBody>
              {loaderData.agents.map((agent) => (
                <AgentListRow key={agent.id} agent={agent} busy={busy} />
              ))}
            </TableBody>
          </Table>
        )}
      </ListCard>
    </>
  );
}
