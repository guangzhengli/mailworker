import { Ulid } from "@mailworker/core";
import { agentNames } from "@web/app/actors.server";
import { can, page } from "@web/app/auth";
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
import { ChevronsUpDownIcon, PenLineIcon, SendIcon } from "lucide-react";
import { Link } from "react-router";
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

    const listed = await services.delivery.list(caller, {
      ...(bucket === null ? {} : { statusIn: statusesIn(bucket) }),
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
      identities,
      mayCompose: can(caller, "admin"),
    };
  });
}

export default function Sent({ loaderData }: Route.ComponentProps) {
  const { rows, cursor, bucket, agent, q, identities } = loaderData;
  const t = useTranslations();

  /** Every control on this page narrows the same list, so each keeps the others. */
  const to = (changes: Record<string, string | null>) => {
    const params = new URLSearchParams();
    const merged: Record<string, string | null> = {
      bucket,
      agent,
      q,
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
          <FilterTab to={to({ bucket: null, cursor: null })} active={bucket === null}>
            {t("sent.bucket.all")}
          </FilterTab>
          {BUCKETS.map((candidate) => (
            <FilterTab
              key={candidate}
              to={to({ bucket: candidate, cursor: null })}
              active={bucket === candidate}
            >
              {t(BUCKET_LABEL[candidate])}
            </FilterTab>
          ))}
        </FilterTabs>

        <div className="ml-auto flex flex-wrap items-center gap-2">
          <SearchForm
            action="/deliveries"
            value={q}
            placeholder={t("sent.searchPlaceholder")}
            label={t("sent.searchLabel")}
            keep={{ bucket, agent }}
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
                    <StatusTag status={row.status} />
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
