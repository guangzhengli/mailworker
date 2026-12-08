import { Ulid } from "@mailworker/core";
import { agentNames } from "@web/app/actors.server";
import { can, page } from "@web/app/auth";
import { capabilitiesOf } from "@web/app/capabilities";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@web/app/components/ui/alert-dialog";
import { Button } from "@web/app/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@web/app/components/ui/dropdown-menu";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@web/app/components/ui/table";
import { BUCKET_LABEL, BUCKETS, isBucket, statusesIn } from "@web/app/deliveries";
import { localeFromMatches, translator } from "@web/app/i18n";
import { cn } from "@web/app/lib/utils";
import {
  COLUMN,
  Empty,
  FilterTab,
  FilterTabs,
  ListCard,
  Mono,
  PageHeader,
  Pager,
  PrimaryCell,
  Relative,
  SearchForm,
  StatusTag,
  Toolbar,
} from "@web/app/ui";
import {
  CheckCheckIcon,
  CheckIcon,
  ChevronsUpDownIcon,
  PenLineIcon,
  RotateCcwIcon,
  SendIcon,
} from "lucide-react";
import { useEffect } from "react";
import { Form, Link, useNavigation, useSubmit } from "react-router";
import { toast } from "sonner";
import { useTranslations } from "use-intl";
import type { Route } from "./+types/deliveries";

export const meta: Route.MetaFunction = ({ matches }) => [
  { title: translator(localeFromMatches(matches))("sent.pageTitle") },
];

export async function loader({ context, request }: Route.LoaderArgs) {
  return await page(context, request, async ({ caller, services, container }) => {
    const url = new URL(request.url);
    const raw = url.searchParams.get("bucket");
    const bucket = isBucket(raw) ? raw : null;
    const cursor = url.searchParams.get("cursor");
    const agent = url.searchParams.get("agent");
    const q = url.searchParams.get("q")?.trim() ?? "";
    const showResolved = bucket === "problem" && url.searchParams.get("resolved") === "1";

    const listed = await services.delivery.list(caller, {
      ...(bucket === null ? {} : { statusIn: statusesIn(bucket) }),
      ...(bucket === "problem" ? { resolved: showResolved } : {}),
      ...(agent === null ? {} : { identityId: Ulid.parse(agent) }),
      ...(q === "" ? {} : { q }),
      ...(cursor === null ? {} : { cursor: Ulid.parse(cursor) }),
    });

    const identities = can(caller, "admin")
      ? (await services.identity.listIdentities(caller)).map((identity) => ({
          id: identity.id,
          name: identity.name,
        }))
      : [];
    const nameOf = await agentNames(container, caller);

    const rows = await Promise.all(
      listed.items.map(async (delivery) => {
        const preview = await services.delivery.preview(caller, delivery.id).catch(() => null);
        return {
          id: delivery.id,
          status: delivery.status,
          source: delivery.source,
          agent:
            delivery.identityId === null ? null : (nameOf.get(delivery.identityId) ?? null),
          recipients: delivery.recipients,
          createdAt: delivery.createdAt,
          resolved: delivery.resolvedAt !== null,
          subject: preview?.subject ?? null,
          from: preview?.from ?? null,
        };
      }),
    );

    return {
      rows,
      cursor: listed.cursor,
      bucket,
      agent,
      q,
      showResolved,
      identities,
      mayCompose: can(caller, "admin"),
      mayResolve: capabilitiesOf(caller).mayApprove,
      loadedAt: new Date().toISOString(),
    };
  });
}

export async function action({ context, request }: Route.ActionArgs) {
  return await page(context, request, async ({ caller, services }) => {
    const form = await request.formData();
    const intent = form.get("intent");
    if (intent === "resolveAll") {
      const before = new Date(String(form.get("before")));
      const count = await services.delivery.resolveAll(
        caller,
        Number.isNaN(before.getTime()) ? {} : { upTo: before },
      );
      return { done: "resolvedAll" as const, id: null, count };
    }
    const id = Ulid.parse(String(form.get("id")));
    if (intent === "reopen") {
      await services.delivery.reopen(caller, id);
      return { done: "reopened" as const, id, count: 1 };
    }
    await services.delivery.resolve(caller, id);
    return { done: "resolved" as const, id, count: 1 };
  });
}

export default function Sent({ loaderData, actionData }: Route.ComponentProps) {
  const { rows, cursor, bucket, agent, q, identities, showResolved, mayResolve } = loaderData;
  const t = useTranslations();
  const submit = useSubmit();
  const busy = useNavigation().state !== "idle";
  const issues = bucket === "problem";

  useEffect(() => {
    if (actionData === undefined) return;
    if (actionData.done === "resolvedAll") {
      toast.success(t("issues.resolvedMany", { count: actionData.count }));
    }
    if (actionData.done === "reopened") toast.success(t("issues.reopenedOne"));
    if (actionData.done === "resolved" && actionData.id !== null) {
      const id = actionData.id;
      toast.success(t("issues.resolvedOne"), {
        action: {
          label: t("issues.undo"),
          onClick: () => void submit({ intent: "reopen", id }, { method: "post" }),
        },
      });
    }
  }, [actionData, submit, t]);

  /** Every control on this page narrows the same list, so each keeps the others. */
  const to = (changes: Record<string, string | null>) => {
    const params = new URLSearchParams();
    const merged: Record<string, string | null> = {
      bucket,
      agent,
      q,
      resolved: showResolved ? "1" : null,
      ...changes,
    };
    for (const [key, value] of Object.entries(merged)) {
      if (value !== null && value !== "") params.set(key, value);
    }
    const query = params.toString();
    return query === "" ? "/deliveries" : `/deliveries?${query}`;
  };

  const activeAgent = identities.find((identity) => identity.id === agent) ?? null;

  return (
    <>
      <PageHeader title={t("sent.title")} description={t("sent.description")}>
        {loaderData.mayCompose && (
          <Button render={<Link to="/compose" />} size="sm">
            <PenLineIcon />
            {t("sent.compose")}
          </Button>
        )}
      </PageHeader>

      <Toolbar>
        <FilterTabs>
          <FilterTab
            to={to({ bucket: null, resolved: null, cursor: null })}
            active={bucket === null}
          >
            {t("sent.bucket.all")}
          </FilterTab>
          {BUCKETS.map((candidate) => (
            <FilterTab
              key={candidate}
              to={to({ bucket: candidate, resolved: null, cursor: null })}
              active={bucket === candidate}
            >
              {t(BUCKET_LABEL[candidate])}
            </FilterTab>
          ))}
        </FilterTabs>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          {issues && (
            <Button
              render={<Link to={to({ resolved: showResolved ? null : "1", cursor: null })} />}
              variant="ghost"
              size="sm"
            >
              {showResolved ? t("issues.showOpen") : t("issues.showResolved")}
            </Button>
          )}
          {issues && !showResolved && mayResolve && rows.length > 0 && (
            <AlertDialog>
              <AlertDialogTrigger
                render={<Button variant="outline" size="sm" disabled={busy} />}
              >
                <CheckCheckIcon />
                {t("issues.resolveAll")}
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{t("issues.resolveAllTitle")}</AlertDialogTitle>
                  <AlertDialogDescription>{t("issues.resolveAllBody")}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
                  <Form method="post">
                    <input type="hidden" name="intent" value="resolveAll" />
                    <input type="hidden" name="before" value={loaderData.loadedAt} />
                    <AlertDialogAction render={<Button type="submit" />}>
                      {t("issues.resolveAll")}
                    </AlertDialogAction>
                  </Form>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
          <SearchForm
            action="/deliveries"
            value={q}
            placeholder={t("sent.searchPlaceholder")}
            label={t("sent.searchLabel")}
            keep={{ bucket, agent, resolved: showResolved ? "1" : null }}
          />
          {identities.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button variant="outline" size="sm">
                    {activeAgent === null ? t("sent.allAgents") : activeAgent.name}
                    <ChevronsUpDownIcon className="text-hint" />
                  </Button>
                }
              />
              <DropdownMenuContent align="end">
                <DropdownMenuItem render={<Link to={to({ agent: null, cursor: null })} />}>
                  {t("sent.allAgents")}
                </DropdownMenuItem>
                {identities.map((identity) => (
                  <DropdownMenuItem
                    key={identity.id}
                    render={<Link to={to({ agent: identity.id, cursor: null })} />}
                  >
                    {identity.name}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </div>
      </Toolbar>

      <ListCard>
        {rows.length === 0 ? (
          <Empty
            icon={<SendIcon />}
            action={
              loaderData.mayCompose && bucket === null && agent === null && q === "" ? (
                <Button render={<Link to="/compose" />} size="sm" variant="outline">
                  {t("sent.compose")}
                </Button>
              ) : (
                <Button render={<Link to="/deliveries" />} size="sm" variant="ghost">
                  {t("sent.clearFilters")}
                </Button>
              )
            }
          >
            {q !== ""
              ? t.rich("sent.noMatch", { query: q, mono: (chunks) => <Mono>{chunks}</Mono> })
              : issues && agent === null
                ? showResolved
                  ? t("issues.emptyResolved")
                  : t("issues.emptyOpen")
                : bucket === null && agent === null
                  ? t("sent.emptyAll")
                  : t("sent.emptyBucket")}
          </Empty>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className={COLUMN.primary}>{t("field.subject")}</TableHead>
                <TableHead className={COLUMN.fit}>{t("field.result")}</TableHead>
                <TableHead className={COLUMN.fit}>{t("field.agent")}</TableHead>
                <TableHead className={cn(COLUMN.fit, "text-right")}>
                  {t("field.created")}
                </TableHead>
                {issues && mayResolve && (
                  <TableHead className={COLUMN.fit}>
                    <span className="sr-only">{t("issues.actions")}</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className={COLUMN.primary}>
                    <PrimaryCell
                      to={`/deliveries/${row.id}`}
                      strong
                      title={
                        row.subject === null || row.subject === "" ? (
                          <span className="text-hint italic">{t("common.noSubject")}</span>
                        ) : (
                          row.subject
                        )
                      }
                      secondary={t("sent.toRecipients", {
                        recipients: row.recipients.join(", "),
                      })}
                    />
                  </TableCell>
                  <TableCell className={COLUMN.fit}>
                    <span className="flex items-center gap-2">
                      <StatusTag status={row.status} />
                      {row.resolved && (
                        <span className="text-xs text-hint">{t("issues.resolvedTag")}</span>
                      )}
                    </span>
                  </TableCell>
                  <TableCell className={COLUMN.fit}>
                    {row.agent !== null ? (
                      <Mono className="text-secondary-text">{row.agent}</Mono>
                    ) : row.source === "console" ? (
                      <span className="text-sm text-secondary-text">{t("sent.byConsole")}</span>
                    ) : (
                      <span className="text-sm text-hint">{t("sent.byAgent")}</span>
                    )}
                  </TableCell>
                  <TableCell className={cn(COLUMN.fit, "text-right")}>
                    <Relative value={row.createdAt} />
                  </TableCell>
                  {issues && mayResolve && (
                    <TableCell className={cn(COLUMN.fit, "text-right")}>
                      <Form method="post">
                        <input type="hidden" name="id" value={row.id} />
                        <input
                          type="hidden"
                          name="intent"
                          value={row.resolved ? "reopen" : "resolve"}
                        />
                        <Button type="submit" variant="ghost" size="sm" disabled={busy}>
                          {row.resolved ? <RotateCcwIcon /> : <CheckIcon />}
                          {row.resolved ? t("issues.reopen") : t("issues.resolve")}
                        </Button>
                      </Form>
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </ListCard>

      {cursor !== null && <Pager to={to({ cursor })} />}
    </>
  );
}
