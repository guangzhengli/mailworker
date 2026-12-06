import { isDomainError, Ulid } from "@mailworker/core";
import { can, page } from "@web/app/auth";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@web/app/components/ui/alert-dialog";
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
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@web/app/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@web/app/components/ui/table";
import { localeFromMatches, type MessageKey, translator } from "@web/app/i18n";
import { cn } from "@web/app/lib/utils";
import { mailHref } from "@web/app/mail";
import type { ShellData } from "@web/app/routes/shell";
import {
  COLUMN,
  Empty,
  FilterTab,
  FilterTabs,
  ListCard,
  Mono,
  PageHeader,
  Pager,
  Relative,
  RowActions,
} from "@web/app/ui";
import { BellIcon, BellOffIcon, MailboxIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { useEffect, useState } from "react";
import { Form, Link, useFetcher, useNavigation, useRouteLoaderData } from "react-router";
import { toast } from "sonner";
import { useTranslations } from "use-intl";
import type { Route } from "./+types/addresses";

export const meta: Route.MetaFunction = ({ matches }) => [
  { title: translator(localeFromMatches(matches))("inboxes.pageTitle") },
];

export async function loader({ context, request }: Route.LoaderArgs) {
  return await page(context, request, async ({ caller, services }) => {
    const url = new URL(request.url);
    const cursor = url.searchParams.get("cursor");

    const raw = url.searchParams.get("view");
    const view: AddressView = isAddressView(raw) ? raw : "inbox";

    const page = await services.mailbox.listInboxes(caller, {
      includeExpired: url.searchParams.get("expired") === "1",
      ...VIEW_QUERY[view],
      ...(cursor === null ? {} : { cursor: Ulid.parse(cursor) }),
    });

    return {
      inboxes: page.items,
      cursor: page.cursor,
      view,
      includeExpired: url.searchParams.get("expired") === "1",
      mayCreate: can(caller, "inbox:write"),
      domains: await services.mailbox.listDomains(caller),
    };
  });
}

export async function action({ context, request }: Route.ActionArgs) {
  return await page(context, request, async ({ caller, services }) => {
    const form = await request.formData();

    if (form.get("intent") === "delete") {
      await services.mailbox.deleteInbox(caller, Ulid.parse(String(form.get("id"))));
      return { created: null, taken: null };
    }

    if (form.get("intent") === "mute") {
      await services.mailbox.updateInbox(caller, Ulid.parse(String(form.get("id"))), {
        muted: form.get("muted") === "1",
      });
      return { created: null, taken: null };
    }

    const ttlMinutes = Number(form.get("ttlMinutes") ?? 0);
    const persistent = form.get("kind") === "persistent";
    const domain = String(form.get("domain") ?? "").trim();
    const name = String(form.get("localPart") ?? "")
      .trim()
      .toLowerCase();

    const naming =
      name === "" ? {} : form.get("random") === null ? { localPart: name } : { prefix: name };

    try {
      const inbox = await services.mailbox.createInbox(caller, {
        kind: persistent ? "persistent" : "ephemeral",
        muted: form.get("watched") === null,
        ...naming,
        ...(domain === "" ? {} : { domain }),
        ...(persistent || !Number.isFinite(ttlMinutes) || ttlMinutes <= 0
          ? {}
          : { ttlMs: ttlMinutes * 60_000 }),
      });

      return { created: inbox.address, taken: null };
    } catch (error) {
      // Reported beside the field rather than on the error boundary, which would
      // replace the page and lose what was typed.
      if (isDomainError(error) && error.code === "address_taken") {
        return { created: null, taken: String(error.details["address"] ?? name) };
      }
      throw error;
    }
  });
}

function NewInbox({
  domains,
  taken,
  created,
  busy,
}: {
  domains: readonly string[];
  taken: string | null;
  created: string | null;
  busy: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<"persistent" | "ephemeral">("persistent");
  const [watched, setWatched] = useState(true);

  useEffect(() => {
    if (created === null) return;
    setOpen(false);
    setKind("persistent");
    setWatched(true);
  }, [created]);
  const t = useTranslations();

  // Reopened by the failed submission itself, so the address that was rejected
  // is still in the field with the error beside it.
  useEffect(() => {
    if (taken !== null) setOpen(true);
  }, [taken]);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" />}>
        <PlusIcon className="size-4" />
        {t("inboxes.create")}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("inboxes.create")}</DialogTitle>
          <DialogDescription>{t("inboxes.createHint")}</DialogDescription>
        </DialogHeader>

        <Form method="post" className="flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="localPart">{t("inboxes.nameLabel")}</Label>
            <div className="flex items-center gap-1.5">
              <Input
                id="localPart"
                name="localPart"
                placeholder={t("inboxes.namePlaceholder")}
                className="font-mono"
                aria-describedby={taken === null ? undefined : "localPart-error"}
              />
              {domains.length > 1 ? (
                <Select
                  name="domain"
                  defaultValue={domains[0]}
                  items={Object.fromEntries(domains.map((domain) => [domain, `@${domain}`]))}
                >
                  <SelectTrigger id="domain" className="w-44">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {domains.map((domain) => (
                      <SelectItem key={domain} value={domain}>
                        @{domain}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <Mono className="shrink-0 text-hint">@{domains[0] ?? ""}</Mono>
              )}
            </div>
            {taken !== null && (
              <p id="localPart-error" role="alert" className="text-danger text-xs">
                {t("inboxes.taken", { address: taken })}
              </p>
            )}
            <div className="mt-1 flex items-center gap-2">
              <Checkbox id="random" name="random" />
              <Label htmlFor="random" className="font-normal text-hint">
                {t("inboxes.randomSuffix")}
              </Label>
            </div>
          </div>

          <div className="flex flex-wrap gap-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor="kind">{t("field.kind")}</Label>
              {/*
               * `items` as well as the two `SelectItem`s: the popup is not
               * mounted on the server, and without the map the trigger renders
               * the raw value until it opens. The two kinds are the wire
               * vocabulary, so label and value coincide here — but stating the
               * map is what keeps the first paint right.
               */}
              <Select
                name="kind"
                value={kind}
                onValueChange={(value) => {
                  const next = value === "ephemeral" ? "ephemeral" : "persistent";
                  setKind(next);
                  setWatched(next === "persistent");
                }}
                items={{
                  ephemeral: t("inboxes.kindEphemeral"),
                  persistent: t("inboxes.kindPersistent"),
                }}
              >
                <SelectTrigger id="kind" className="w-36">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ephemeral">{t("inboxes.kindEphemeral")}</SelectItem>
                  <SelectItem value="persistent">{t("inboxes.kindPersistent")}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex flex-col gap-2">
              <Label htmlFor="ttlMinutes">{t("inboxes.ttlLabel")}</Label>
              <Input
                id="ttlMinutes"
                name="ttlMinutes"
                type="number"
                min={1}
                defaultValue={60}
                disabled={kind === "persistent"}
                className="w-28 tabular-nums"
              />
            </div>
          </div>

          <div className="flex items-start gap-2">
            <Checkbox
              id="watched"
              name="watched"
              checked={watched}
              onCheckedChange={(checked) => setWatched(checked === true)}
            />
            <div className="flex flex-col gap-0.5">
              <Label htmlFor="watched">{t("inboxes.watchedLabel")}</Label>
              <span className="text-xs text-hint">{t("inboxes.watchedHint")}</span>
            </div>
          </div>

          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {t("common.cancel")}
            </DialogClose>
            <Button type="submit" disabled={busy}>
              {t("inboxes.create")}
            </Button>
          </DialogFooter>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

type InboxRow = Route.ComponentProps["loaderData"]["inboxes"][number];

function AddressRow({
  inbox,
  editable,
  busy,
}: {
  inbox: InboxRow;
  editable: boolean;
  busy: boolean;
}) {
  const t = useTranslations();
  const fetcher = useFetcher();
  const [confirming, setConfirming] = useState(false);
  const pending = fetcher.formData?.get("muted");
  const muted = pending === undefined || pending === null ? inbox.muted : pending === "1";

  return (
    <TableRow>
      <TableCell className={COLUMN.primary}>
        <Link
          to={mailHref({ view: "all", inbox: inbox.id })}
          className="block truncate font-mono text-sm text-title hover:text-primary hover:underline"
        >
          {inbox.address}
        </Link>
        <div className="mt-0.5 flex items-center gap-1.5 truncate text-sm text-hint">
          <span>
            {inbox.kind === "persistent"
              ? t("inboxes.kindPersistent")
              : t("inboxes.kindEphemeral")}
          </span>
          {inbox.expiresAt !== null && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                <Relative
                  value={inbox.expiresAt}
                  className="text-hint"
                  label={(time) => t("inboxes.expiresIn", { time })}
                />
              </span>
            </>
          )}
          {muted && (
            <>
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1">
                <BellOffIcon className="size-3" />
                {t("inboxes.muted")}
              </span>
            </>
          )}
        </div>
      </TableCell>
      <TableCell className={COLUMN.fit}>
        <Relative value={inbox.createdAt} />
      </TableCell>
      {editable && (
        <TableCell className={cn(COLUMN.fit, "text-right")}>
          <RowActions
            label={t("inboxes.actions", { address: inbox.address })}
            actions={[
              ...(inbox.kind === "persistent"
                ? [
                    {
                      label: muted ? t("mail.unmute") : t("mail.mute"),
                      icon: muted ? <BellIcon /> : <BellOffIcon />,
                      disabled: busy || fetcher.state !== "idle",
                      onSelect: () =>
                        fetcher.submit(
                          { intent: "mute", id: inbox.id, muted: muted ? "0" : "1" },
                          { method: "post" },
                        ),
                    },
                  ]
                : []),
              {
                label: t("inboxes.deleteConfirm"),
                icon: <Trash2Icon />,
                destructive: true,
                onSelect: () => setConfirming(true),
              },
            ]}
          />
          <DeleteInboxDialog
            open={confirming}
            onOpenChange={setConfirming}
            id={inbox.id}
            address={inbox.address}
            busy={busy}
          />
        </TableCell>
      )}
    </TableRow>
  );
}

function DeleteInboxDialog({
  open,
  onOpenChange,
  id,
  address,
  busy,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  id: string;
  address: string;
  busy: boolean;
}) {
  const t = useTranslations();

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("inboxes.deleteTitle")}</AlertDialogTitle>
          <AlertDialogDescription>
            {t.rich("inboxes.deleteBody", {
              address,
              mono: (chunks) => <Mono className="text-body">{chunks}</Mono>,
            })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
          <Form method="post" onSubmit={() => onOpenChange(false)}>
            <input type="hidden" name="intent" value="delete" />
            <input type="hidden" name="id" value={id} />
            <AlertDialogAction
              render={
                <Button type="submit" variant="destructive" disabled={busy}>
                  {t("inboxes.deleteConfirm")}
                </Button>
              }
            />
          </Form>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export default function Inboxes({ loaderData, actionData }: Route.ComponentProps) {
  const busy = useNavigation().state !== "idle";
  const created = actionData?.created ?? null;
  const taken = actionData?.taken ?? null;
  const t = useTranslations();
  const shell = useRouteLoaderData<ShellData>("routes/shell");
  const viewCounts = {
    inbox: shell?.addresses.length ?? 0,
    muted: shell?.counts.mutedPersistentInboxes ?? 0,
    temporary: shell?.counts.activeEphemeralInboxes ?? 0,
  };

  useEffect(() => {
    if (created !== null) toast.success(t("inboxes.created"), { description: created });
  }, [created, t]);

  return (
    <>
      <PageHeader title={t("inboxes.title")} description={t("inboxes.description")}>
        {loaderData.mayCreate && (
          <NewInbox domains={loaderData.domains} taken={taken} created={created} busy={busy} />
        )}
      </PageHeader>

      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <FilterTabs>
          {ADDRESS_VIEWS.map((view) => (
            <FilterTab
              key={view}
              to={inboxesHref({ view, expired: loaderData.includeExpired })}
              active={loaderData.view === view}
              {...(view === "all" ? {} : { count: viewCounts[view] })}
            >
              {t(VIEW_LABEL[view])}
            </FilterTab>
          ))}
        </FilterTabs>
        <Button
          render={
            <Link
              to={inboxesHref({
                view: loaderData.view,
                expired: !loaderData.includeExpired,
              })}
            />
          }
          variant="ghost"
          size="sm"
        >
          {loaderData.includeExpired ? t("inboxes.hideExpired") : t("inboxes.showExpired")}
        </Button>
      </div>

      <ListCard>
        {loaderData.inboxes.length === 0 ? (
          <Empty icon={<MailboxIcon />}>
            {t.rich("inboxes.empty", { mono: (chunks) => <Mono>{chunks}</Mono> })}
          </Empty>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className={COLUMN.primary}>{t("field.address")}</TableHead>
                <TableHead className={COLUMN.fit}>{t("field.created")}</TableHead>
                {loaderData.mayCreate && <TableHead className={COLUMN.fit} />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {loaderData.inboxes.map((inbox) => (
                <AddressRow
                  key={inbox.id}
                  inbox={inbox}
                  editable={loaderData.mayCreate}
                  busy={busy}
                />
              ))}
            </TableBody>
          </Table>
        )}
      </ListCard>

      {loaderData.cursor !== null && (
        <Pager
          to={inboxesHref({
            view: loaderData.view,
            expired: loaderData.includeExpired,
            cursor: loaderData.cursor,
          })}
        />
      )}
    </>
  );
}

const ADDRESS_VIEWS = ["inbox", "muted", "temporary", "all"] as const;
type AddressView = (typeof ADDRESS_VIEWS)[number];

function isAddressView(value: string | null): value is AddressView {
  return value !== null && (ADDRESS_VIEWS as readonly string[]).includes(value);
}

/** Each view but "all" is one sidebar group, so every address sits in exactly one. */
const VIEW_QUERY = {
  inbox: { kind: "persistent", muted: false },
  muted: { kind: "persistent", muted: true },
  temporary: { kind: "ephemeral" },
  all: {},
} as const satisfies Record<
  AddressView,
  { kind?: "persistent" | "ephemeral"; muted?: boolean }
>;

const VIEW_LABEL = {
  inbox: "inboxes.viewInbox",
  muted: "inboxes.kindMuted",
  temporary: "inboxes.kindEphemeral",
  all: "inboxes.kindAll",
} as const satisfies Record<AddressView, MessageKey>;

function inboxesHref({
  view,
  expired,
  cursor,
}: {
  view: AddressView;
  expired: boolean;
  cursor?: string | null;
}): string {
  const params = new URLSearchParams();
  if (view !== "inbox") params.set("view", view);
  if (expired) params.set("expired", "1");
  if (cursor !== undefined && cursor !== null) params.set("cursor", cursor);
  const query = params.toString();
  return query === "" ? "/settings/addresses" : `/settings/addresses?${query}`;
}
