import type { Ulid } from "@mailworker/core";
import { page } from "@web/app/auth";
import { canOpen, capabilitiesOf, type PagePath } from "@web/app/capabilities";
import { ComposeProvider, useCompose } from "@web/app/components/compose-panel";
import { Button } from "@web/app/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@web/app/components/ui/dropdown-menu";
import { Separator } from "@web/app/components/ui/separator";
import { TooltipProvider } from "@web/app/components/ui/tooltip";
import { statusesIn } from "@web/app/deliveries";
import type { MessageKey } from "@web/app/i18n";
import { cn } from "@web/app/lib/utils";
import { folderOf, labelTone, mailHref, readFilters } from "@web/app/mail";
import { Tag } from "@web/app/ui";
import type { MailCounts } from "@web/workers/adapters";
import {
  ActivityIcon,
  ArrowLeftIcon,
  AtSignIcon,
  BanIcon,
  BellOffIcon,
  CheckIcon,
  ChevronsUpDownIcon,
  FingerprintIcon,
  InboxIcon,
  LayersIcon,
  LogOutIcon,
  type LucideIcon,
  MailboxIcon,
  MenuIcon,
  PenLineIcon,
  PlusIcon,
  SendIcon,
  ServerIcon,
  SettingsIcon,
  ShieldCheckIcon,
  SlidersHorizontalIcon,
  StarIcon,
  TimerIcon,
  TruckIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Form, Link, Outlet, useLocation, useSearchParams } from "react-router";
import { useTranslations } from "use-intl";
import type { Route } from "./+types/shell";

/** The layout every real page sits inside, and the single place authentication is checked. */
export async function loader({ context, request }: Route.LoaderArgs) {
  return await page(context, request, async ({ caller, services, container }) => {
    const capabilities = capabilitiesOf(caller);
    const { admin, readsMail, readsInboxes } = capabilities;
    const now = new Date();

    // Each block only when the session may read it: a narrow key must still be
    // able to open the pages its scopes allow.
    // Muted addresses fold into one entry, so the sidebar only lists what a
    // person reads; paging keeps them from crowding out the rest.
    const watchedAddresses = async () => {
      const items = [];
      let cursor: Ulid | null = null;
      do {
        const page = await services.mailbox.listInboxes(caller, {
          kind: "persistent",
          muted: false,
          limit: 100,
          ...(cursor === null ? {} : { cursor }),
        });
        items.push(...page.items);
        cursor = page.cursor;
      } while (cursor !== null && items.length < 500);
      return items;
    };
    const [environments, counts, labels, addresses] = await Promise.all([
      // A credential bound to one environment cannot list the others.
      admin ? services.identity.listEnvironments(caller) : Promise.resolve([]),
      readsMail
        ? container.dashboard.mailCounts(caller, now, statusesIn("problem"))
        : Promise.resolve(NO_COUNTS),
      readsMail ? services.mailbox.listLabels(caller) : Promise.resolve([]),
      readsInboxes ? watchedAddresses() : Promise.resolve([]),
    ]);

    return {
      accountId: caller.accountId,
      mode: caller.mode,
      environments: environments.map((environment) => ({
        id: environment.id,
        env: environment.env,
        name: environment.name,
        mode: environment.mode,
      })),
      ...capabilities,
      counts,
      labels: labels.map((label) => ({
        id: label.id,
        name: label.name,
        unread: label.unreadCount,
        total: label.messageCount,
        lastUsedAt: label.lastUsedAt,
      })),
      addresses: [...addresses]
        .sort(
          (left, right) =>
            left.domain.localeCompare(right.domain) ||
            left.address.localeCompare(right.address),
        )
        .map((inbox) => ({
          id: inbox.id,
          address: inbox.address,
          localPart: inbox.localPart,
          domain: inbox.domain,
          displayName: inbox.displayName,
        })),
    };
  });
}

const NO_COUNTS: MailCounts = {
  inboxUnread: 0,
  unreadByInbox: {},
  activeEphemeralInboxes: 0,
  mutedPersistentInboxes: 0,
  pendingApproval: 0,
  problems: 0,
};

export type ShellData = Route.ComponentProps["loaderData"];

function isSettingsPath(pathname: string): boolean {
  return pathname === "/settings" || pathname.startsWith("/settings/");
}

const LABELS_SHOWN = 8;

function SideLink({
  to,
  active,
  label,
  Icon,
  count,
  tone,
  subtle,
  title,
  onNavigate,
}: {
  to: string;
  active: boolean;
  label: React.ReactNode;
  Icon?: LucideIcon;
  count?: number;
  tone?: "warning" | "danger";
  subtle?: boolean;
  title?: string | undefined;
  onNavigate?: (() => void) | undefined;
}) {
  return (
    <Link
      to={to}
      title={title}
      aria-current={active ? "page" : undefined}
      onClick={onNavigate}
      className={cn(
        "flex h-7 items-center gap-2 rounded-control px-2 text-sm transition-colors",
        active
          ? "bg-selected font-medium text-title"
          : subtle
            ? "text-secondary-text hover:bg-hover hover:text-title"
            : "text-body hover:bg-hover hover:text-title",
      )}
    >
      {Icon !== undefined && <Icon className="size-4 shrink-0 text-secondary-text" />}
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count !== undefined && count > 0 && (
        <span
          className={cn(
            "shrink-0 text-xs tabular-nums",
            tone === "danger"
              ? "font-medium text-danger"
              : tone === "warning"
                ? "font-medium text-warning"
                : active
                  ? "font-semibold text-title"
                  : "font-medium text-secondary-text",
          )}
        >
          {count > 999 ? "999+" : count}
        </span>
      )}
    </Link>
  );
}

function Group({
  title,
  action,
  children,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-0.5 pt-4">
      <div className="flex h-6 items-center justify-between px-2">
        <span className="text-xs font-medium text-hint">{title}</span>
        {action}
      </div>
      {children}
    </div>
  );
}

function MailNav({
  data,
  onNavigate,
}: {
  data: ShellData;
  onNavigate?: (() => void) | undefined;
}) {
  const t = useTranslations();
  const location = useLocation();
  const [search] = useSearchParams();
  const compose = useCompose();
  const [allLabels, setAllLabels] = useState(false);

  const onMail = location.pathname === "/mail" || location.pathname.startsWith("/mail/");
  const filters = readFilters(search);
  const folder = onMail ? folderOf(filters) : null;
  const domains = new Set(data.addresses.map((address) => address.domain));
  const labels = allLabels ? data.labels : data.labels.slice(0, LABELS_SHOWN);

  return (
    <>
      {compose.available && (
        <Button
          className="mt-3 w-full justify-start gap-2 px-2"
          onClick={() => {
            compose.open();
            onNavigate?.();
          }}
        >
          <PenLineIcon />
          {t("shell.compose")}
        </Button>
      )}

      {canOpen(data, "/mail") && (
        <nav aria-label={t("shell.folders")} className="flex flex-col gap-0.5 pt-3">
          <SideLink
            to="/mail"
            active={folder === "inbox"}
            label={t("mail.view.inbox")}
            Icon={MailboxIcon}
            count={data.counts.inboxUnread}
            onNavigate={onNavigate}
          />
          <SideLink
            to={mailHref({ view: "starred" })}
            active={folder === "starred"}
            label={t("mail.view.starred")}
            Icon={StarIcon}
            onNavigate={onNavigate}
          />
          <SideLink
            to={mailHref({ view: "sent" })}
            active={folder === "sent"}
            label={t("mail.view.sent")}
            Icon={SendIcon}
            onNavigate={onNavigate}
          />
          <SideLink
            to={mailHref({ view: "all" })}
            active={folder === "all"}
            label={t("mail.view.all")}
            Icon={LayersIcon}
            onNavigate={onNavigate}
          />
        </nav>
      )}

      {(canOpen(data, "/approvals") || canOpen(data, "/deliveries")) && (
        <Group title={t("shell.sending")}>
          {canOpen(data, "/approvals") && (
            <SideLink
              to="/approvals"
              active={location.pathname === "/approvals"}
              label={t("nav.approvals")}
              Icon={ShieldCheckIcon}
              count={data.counts.pendingApproval}
              tone="warning"
              onNavigate={onNavigate}
            />
          )}
          {canOpen(data, "/deliveries") && (
            <SideLink
              to="/deliveries"
              active={
                location.pathname === "/deliveries" ||
                location.pathname.startsWith("/deliveries/")
              }
              label={t("nav.deliveries")}
              Icon={TruckIcon}
              count={data.counts.problems}
              tone="danger"
              title={data.counts.problems > 0 ? t("shell.failed") : undefined}
              onNavigate={onNavigate}
            />
          )}
        </Group>
      )}

      {data.labels.length > 0 && (
        <Group title={t("shell.labels")}>
          {labels.map((label) => (
            <SideLink
              key={label.id}
              to={mailHref({ view: "all", label: label.name })}
              active={onMail && filters.label?.toLowerCase() === label.name.toLowerCase()}
              label={
                <span className="flex items-center gap-2.5">
                  <span
                    aria-hidden="true"
                    className={cn("size-2 shrink-0 rounded-full", labelTone(label.name))}
                  />
                  <span className="truncate">{label.name}</span>
                </span>
              }
              count={label.unread}
              onNavigate={onNavigate}
            />
          ))}
          {data.labels.length > LABELS_SHOWN && (
            <button
              type="button"
              onClick={() => setAllLabels((open) => !open)}
              className="h-7 rounded-control px-3 text-left text-sm text-hint hover:text-title"
            >
              {allLabels
                ? t("shell.fewerLabels")
                : t("shell.moreLabels", { count: data.labels.length - LABELS_SHOWN })}
            </button>
          )}
        </Group>
      )}

      {canOpen(data, "/settings/addresses") && (
        <Group
          title={t("shell.addresses")}
          action={
            data.writesInboxes && (
              <Link
                to="/settings/addresses"
                onClick={onNavigate}
                aria-label={t("shell.newAddress")}
                title={t("shell.newAddress")}
                className="rounded-sm text-hint hover:text-title"
              >
                <PlusIcon className="size-3.5" />
              </Link>
            )
          }
        >
          {[...domains].map((domain) => (
            <div key={domain} className="flex flex-col gap-0.5">
              <div className="truncate px-2 pt-1.5 text-xs text-hint" title={domain}>
                {domain}
              </div>
              {data.addresses
                .filter((address) => address.domain === domain)
                .map((address) => (
                  <SideLink
                    key={address.id}
                    to={mailHref({ view: "all", inbox: address.id })}
                    active={onMail && filters.inbox === address.id}
                    label={address.localPart}
                    title={address.address}
                    Icon={AtSignIcon}
                    count={data.counts.unreadByInbox[address.id] ?? 0}
                    onNavigate={onNavigate}
                  />
                ))}
            </div>
          ))}
          {(data.counts.mutedPersistentInboxes > 0 ||
            data.counts.activeEphemeralInboxes > 0) && (
            <div className="flex flex-col gap-0.5 pt-2">
              {data.counts.mutedPersistentInboxes > 0 && (
                <SideLink
                  to="/settings/addresses?view=muted"
                  active={false}
                  subtle
                  label={t("shell.mutedAddresses", {
                    count: data.counts.mutedPersistentInboxes,
                  })}
                  Icon={BellOffIcon}
                  onNavigate={onNavigate}
                />
              )}
              {data.counts.activeEphemeralInboxes > 0 && (
                <SideLink
                  to="/settings/addresses?view=temporary"
                  active={false}
                  subtle
                  label={t("shell.temporary", { count: data.counts.activeEphemeralInboxes })}
                  Icon={TimerIcon}
                  onNavigate={onNavigate}
                />
              )}
            </div>
          )}
          {data.addresses.length === 0 &&
            data.counts.activeEphemeralInboxes === 0 &&
            data.counts.mutedPersistentInboxes === 0 && (
              <Link
                to="/settings/addresses"
                onClick={onNavigate}
                className="px-3 py-1 text-sm text-secondary-text hover:text-title"
              >
                {t("shell.addAddress")}
              </Link>
            )}
        </Group>
      )}
    </>
  );
}

type SettingsSection = {
  readonly to: PagePath;
  readonly label: MessageKey;
  readonly Icon: LucideIcon;
};

const SETTINGS_GROUPS: ReadonlyArray<{
  readonly title: MessageKey;
  readonly sections: readonly SettingsSection[];
}> = [
  {
    title: "settingsNav.personal",
    sections: [{ to: "/settings", label: "settingsNav.general", Icon: SlidersHorizontalIcon }],
  },
  {
    title: "settingsNav.workspace",
    sections: [
      {
        to: "/settings/addresses",
        label: "settingsNav.addresses",
        Icon: InboxIcon,
      },
      {
        to: "/settings/agents",
        label: "settingsNav.agents",
        Icon: FingerprintIcon,
      },
      {
        to: "/settings/environments",
        label: "settingsNav.environments",
        Icon: ServerIcon,
      },
      {
        to: "/settings/suppressions",
        label: "settingsNav.suppressions",
        Icon: BanIcon,
      },
      { to: "/settings/health", label: "settingsNav.health", Icon: ActivityIcon },
    ],
  },
];

function SettingsNav({
  data,
  onNavigate,
}: {
  data: ShellData;
  onNavigate?: (() => void) | undefined;
}) {
  const t = useTranslations();
  const location = useLocation();

  return (
    <nav aria-label={t("nav.settings")} className="flex flex-col pt-3">
      <Link
        to="/mail"
        onClick={onNavigate}
        className="flex h-7 items-center gap-2 rounded-control px-2 text-sm text-body transition-colors hover:bg-hover hover:text-title"
      >
        <ArrowLeftIcon className="size-4 shrink-0" />
        {t("settingsNav.back")}
      </Link>
      {SETTINGS_GROUPS.map((group) => {
        const sections = group.sections.filter((section) => canOpen(data, section.to));
        if (sections.length === 0) return null;
        return (
          <Group key={group.title} title={t(group.title)}>
            {sections.map((section) => (
              <SideLink
                key={section.to}
                to={section.to}
                active={location.pathname === section.to}
                label={t(section.label)}
                Icon={section.Icon}
                onNavigate={onNavigate}
              />
            ))}
          </Group>
        );
      })}
    </nav>
  );
}

/**
 * The environment switcher. A form POST rather than a link, because switching
 * writes the cookie the server reads when it builds the `Caller`.
 */
function EnvironmentSwitcher({ data }: { data: ShellData }) {
  const t = useTranslations();
  const current =
    data.environments.find((environment) => environment.id === data.accountId) ?? null;
  const label = current?.name ?? data.accountId;

  if (data.environments.length < 2) {
    return (
      <div className="flex h-8 items-center gap-2 rounded-control border border-border bg-input/30 px-3 text-sm text-secondary-text">
        <span className="truncate">{label}</span>
        <ModeTag mode={data.mode} />
      </div>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            className="w-full justify-between rounded-control"
            aria-label={t("env.switch")}
          />
        }
      >
        <span className="flex min-w-0 items-center gap-2">
          <span className="truncate">{label}</span>
          <ModeTag mode={data.mode} />
        </span>
        <ChevronsUpDownIcon className="size-4 shrink-0 text-hint" />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-56">
        {data.environments.map((environment) => (
          <Form method="post" action="/environment" key={environment.id}>
            <input type="hidden" name="accountId" value={environment.id} />
            <DropdownMenuItem
              render={
                <button type="submit" className="w-full">
                  <span className="flex w-full items-center gap-2">
                    <CheckIcon
                      className={cn(
                        "size-4 shrink-0",
                        environment.id === data.accountId ? "opacity-100" : "opacity-0",
                      )}
                    />
                    <span className="flex-1 truncate text-left">{environment.name}</span>
                    <ModeTag mode={environment.mode} />
                  </span>
                </button>
              }
            />
          </Form>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ModeTag({ mode }: { mode: string }) {
  const t = useTranslations();
  return (
    <Tag tone={mode === "live" ? "neutral" : "warning"}>
      {mode === "live" ? t("env.modeLive") : t("env.modeTest")}
    </Tag>
  );
}

function SidebarBody({
  data,
  onNavigate,
}: {
  data: ShellData;
  onNavigate?: (() => void) | undefined;
}) {
  const location = useLocation();
  const t = useTranslations();
  const inSettings = isSettingsPath(location.pathname);

  return (
    <div className="flex h-full flex-col px-2.5 py-3">
      <div className="px-2 pt-1 pb-3">
        <span className="font-semibold tracking-tight text-title">Mailworker</span>
      </div>
      <EnvironmentSwitcher data={data} />

      <div className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1 pb-3">
        {inSettings ? (
          <SettingsNav data={data} onNavigate={onNavigate} />
        ) : (
          <MailNav data={data} onNavigate={onNavigate} />
        )}
      </div>

      <Separator className="mb-2" />
      {!inSettings && (
        <div>
          <SideLink
            to="/settings"
            active={false}
            label={t("nav.settings")}
            Icon={SettingsIcon}
            onNavigate={onNavigate}
          />
        </div>
      )}
      <Form method="post" action="/logout">
        <Button
          type="submit"
          variant="ghost"
          size="sm"
          className="h-7 w-full justify-start gap-2 px-2 font-normal text-body"
        >
          <LogOutIcon className="size-4" />
          {t("shell.signOut")}
        </Button>
      </Form>
    </div>
  );
}

function useDrawer(open: boolean, close: () => void) {
  const drawer = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusable = () =>
      Array.from(
        drawer.current?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      );
    const frame = requestAnimationFrame(() => (focusable()[0] ?? drawer.current)?.focus());
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
        return;
      }
      if (event.key !== "Tab") return;
      const items = focusable();
      const first = items[0];
      const last = items[items.length - 1];
      if (first === undefined || last === undefined) {
        event.preventDefault();
        return;
      }
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", onKeyDown);
      document.body.style.overflow = previousOverflow;
      opener.current?.focus();
    };
  }, [open, close]);

  return { drawer, opener };
}

export default function Shell({ loaderData }: Route.ComponentProps) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const close = useRef(() => setDrawerOpen(false)).current;
  const { drawer, opener } = useDrawer(drawerOpen, close);
  const location = useLocation();
  const t = useTranslations();
  const onMail = location.pathname === "/mail" || location.pathname.startsWith("/mail/");

  return (
    <TooltipProvider>
      <ComposeProvider enabled={loaderData.admin}>
        <div className="min-h-dvh md:grid md:grid-cols-[15rem_minmax(0,1fr)]">
          <aside className="sticky top-0 hidden h-dvh border-r border-sidebar-border bg-sidebar md:block">
            <SidebarBody data={loaderData} />
          </aside>

          <header className="sticky top-0 z-30 flex items-center gap-3 border-b border-sidebar-border bg-sidebar/80 px-3 py-2 backdrop-blur-md md:hidden">
            <Button
              ref={opener}
              variant="ghost"
              size="icon-sm"
              aria-label={t("shell.openNav")}
              aria-expanded={drawerOpen}
              onClick={() => setDrawerOpen(true)}
            >
              <MenuIcon className="size-4" />
            </Button>
            <span className="font-medium text-title">Mailworker</span>
            <span className="ml-auto">
              <ModeTag mode={loaderData.mode} />
            </span>
          </header>

          {/* A plain overlay rather than a modal Dialog: navigation must not mark
              the page it links into as inert. */}
          {drawerOpen && (
            <div className="fixed inset-0 z-50 md:hidden">
              <button
                type="button"
                tabIndex={-1}
                aria-label={t("shell.closeNav")}
                className="absolute inset-0 bg-foreground/25 backdrop-blur-[2px]"
                onClick={close}
              />
              <div
                ref={drawer}
                role="dialog"
                aria-label={t("shell.nav")}
                aria-modal="true"
                tabIndex={-1}
                className="absolute inset-y-0 left-0 w-64 border-r border-sidebar-border bg-sidebar shadow-lg"
              >
                <SidebarBody data={loaderData} onNavigate={close} />
              </div>
            </div>
          )}

          <div className="min-w-0">
            {onMail ? (
              <main>
                <Outlet />
              </main>
            ) : (
              <main className="px-5 py-6 md:px-8 md:py-8">
                <div className="mx-auto max-w-6xl">
                  <Outlet />
                </div>
              </main>
            )}
          </div>
        </div>
      </ComposeProvider>
    </TooltipProvider>
  );
}
