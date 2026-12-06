import { mergeProps } from "@base-ui/react/merge-props";
import { useRender } from "@base-ui/react/use-render";
import { EmailAddress } from "@mailworker/core";
import type { Actor } from "@web/app/actors.server";
import { Badge } from "@web/app/components/ui/badge";
import { Button } from "@web/app/components/ui/button";
import { Card } from "@web/app/components/ui/card";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@web/app/components/ui/dropdown-menu";
import { Input } from "@web/app/components/ui/input";
import type { MessageKey } from "@web/app/i18n";
import { formatAbsolute, formatClock, formatRelative } from "@web/app/i18n/format";
import { cn } from "@web/app/lib/utils";
import { cva, type VariantProps } from "class-variance-authority";
import {
  CheckIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CopyIcon,
  DownloadIcon,
  MoreHorizontalIcon,
  PaperclipIcon,
  SearchIcon,
} from "lucide-react";
import { useState } from "react";
import { Form, Link } from "react-router";
import { useLocale, useTranslations } from "use-intl";

export function When({
  value,
  className,
  timeOnly,
}: {
  value: Date | string | null;
  className?: string;
  /** For a run of times on one day, where the date would only repeat. */
  timeOnly?: boolean;
}) {
  const t = useTranslations();
  const locale = useLocale();
  if (value === null) return <span className="text-hint">{t("common.dash")}</span>;
  const date = typeof value === "string" ? new Date(value) : value;
  return (
    <time
      dateTime={date.toISOString()}
      title={date.toISOString()}
      className={cn("text-secondary-text tabular-nums", className)}
    >
      {timeOnly === true ? formatClock(locale, date) : formatAbsolute(locale, date)}
    </time>
  );
}

export function Relative({
  value,
  className,
  label,
}: {
  value: Date | string | null;
  className?: string;
  /** Wraps the relative time in a sentence, so word order follows the language. */
  label?: (time: string) => string;
}) {
  const t = useTranslations();
  const locale = useLocale();
  if (value === null) return <span className="text-hint">{t("common.dash")}</span>;
  const date = typeof value === "string" ? new Date(value) : value;
  return (
    <time
      dateTime={date.toISOString()}
      title={date.toISOString()}
      className={cn("text-secondary-text tabular-nums whitespace-nowrap", className)}
    >
      {label === undefined ? formatRelative(locale, date) : label(formatRelative(locale, date))}
    </time>
  );
}

const TONE_CLASS = {
  success: "border-success-border bg-success-bg text-success",
  warning: "border-warning-border bg-warning-bg text-warning",
  danger: "border-danger-border bg-danger-bg text-danger",
  info: "border-info-border bg-info-bg text-info",
  neutral: "border-neutral-border bg-neutral-bg text-neutral",
} as const;

export type Tone = keyof typeof TONE_CLASS;

const toneVariants = cva("", {
  variants: { tone: TONE_CLASS },
  defaultVariants: { tone: "neutral" },
});

export function Tag({
  tone,
  className,
  children,
  ...props
}: Omit<React.ComponentProps<typeof Badge>, "variant"> & VariantProps<typeof toneVariants>) {
  return (
    <Badge variant="outline" className={cn(toneVariants({ tone }), className)} {...props}>
      {children}
    </Badge>
  );
}

const calloutVariants = cva(
  "flex flex-wrap items-center justify-between gap-3 rounded-lg border px-4 py-3 text-sm",
  {
    variants: { tone: TONE_CLASS },
    defaultVariants: { tone: "info" },
  },
);

export function Callout({
  tone,
  icon,
  actions,
  className,
  children,
  ...props
}: React.ComponentProps<"div"> &
  VariantProps<typeof calloutVariants> & {
    icon?: React.ReactNode;
    actions?: React.ReactNode;
  }) {
  return (
    <div className={cn(calloutVariants({ tone }), className)} {...props}>
      <span className="flex min-w-0 items-start gap-2">
        {icon !== undefined && <span className="mt-px shrink-0 [&>svg]:size-4">{icon}</span>}
        <span className="min-w-0">{children}</span>
      </span>
      {actions}
    </div>
  );
}

const DELIVERY_TONES: Record<string, Tone> = {
  delivered: "success",
  bounced: "danger",
  failed: "danger",
  rejected: "danger",
  complained: "warning",
  deferred: "warning",
  pending_approval: "warning",
};

const DELIVERY_LABELS = {
  draft: "status.draft",
  pending_approval: "status.pendingApproval",
  queued: "status.queued",
  dispatching: "status.dispatching",
  dispatched: "status.dispatched",
  deferred: "status.deferred",
  delivered: "status.delivered",
  bounced: "status.bounced",
  complained: "status.complained",
  failed: "status.failed",
  rejected: "status.rejected",
} as const satisfies Record<string, MessageKey>;

function deliveryLabel(t: (key: MessageKey) => string, value: string): string {
  const key = DELIVERY_LABELS[value as keyof typeof DELIVERY_LABELS];
  return key === undefined ? value.replaceAll("_", " ") : t(key);
}

export function StatusTag({ status }: { status: string }) {
  const t = useTranslations();
  return <Tag tone={DELIVERY_TONES[status] ?? "neutral"}>{deliveryLabel(t, status)}</Tag>;
}

export function Provenance({ trusted }: { trusted: boolean }) {
  const t = useTranslations();

  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <Tag tone={trusted ? "success" : "warning"} title={t("provenance.attribution")}>
        {trusted ? t("provenance.trusted") : t("provenance.unverified")}
      </Tag>
    </span>
  );
}

export function Live({ status }: { status: "connecting" | "live" | "offline" }) {
  const t = useTranslations();
  const label =
    status === "live"
      ? t("live.liveTitle")
      : status === "connecting"
        ? t("live.connectingTitle")
        : t("live.offlineTitle");

  return (
    <span className="inline-flex items-center gap-2 text-xs text-secondary-text" title={label}>
      <span className="relative flex size-2">
        {status === "live" && (
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-60" />
        )}
        <span
          className={cn(
            "relative inline-flex size-2 rounded-full",
            status === "live" && "bg-success",
            status === "connecting" && "bg-warning",
            status === "offline" && "bg-danger",
          )}
        />
      </span>
      {status === "live"
        ? t("live.live")
        : status === "connecting"
          ? t("live.connecting")
          : t("live.offline")}
    </span>
  );
}

export function Empty({
  icon,
  children,
  action,
  compact,
}: {
  icon?: React.ReactNode;
  children: React.ReactNode;
  action?: React.ReactNode;
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex flex-col items-center gap-3 px-4 text-center",
        compact === true ? "py-6" : "py-14",
      )}
    >
      {icon !== undefined && (
        <span className="flex size-10 items-center justify-center rounded-full bg-muted text-hint [&>svg]:size-5">
          {icon}
        </span>
      )}
      <p className="m-0 max-w-prose text-sm text-secondary-text">{children}</p>
      {action}
    </div>
  );
}

export function Bytes({ value }: { value: number }) {
  const units = ["B", "KB", "MB"];
  let n = value;
  let i = 0;
  while (n >= 1024 && i < units.length - 1) {
    n /= 1024;
    i++;
  }
  return (
    <span className="tabular-nums whitespace-nowrap">
      {i === 0 ? n : n.toFixed(1)}
      <span className="text-hint"> {units[i]}</span>
    </span>
  );
}

export function PageHeader({
  title,
  description,
  back,
  children,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  back?: { to: string; label: string };
  children?: React.ReactNode;
}) {
  return (
    <header className="mb-6">
      {back !== undefined && (
        <Link
          to={back.to}
          className="mb-2.5 inline-flex items-center gap-1 text-sm text-secondary-text transition-colors hover:text-title"
        >
          <ChevronLeftIcon className="size-3.5" />
          {back.label}
        </Link>
      )}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold tracking-tight text-title">{title}</h1>
          {description && <p className="mt-1 text-sm text-secondary-text">{description}</p>}
        </div>
        {children && <div className="flex shrink-0 items-center gap-2">{children}</div>}
      </div>
    </header>
  );
}

export function SectionTitle({
  children,
  actions,
  className,
}: {
  children: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn("mt-8 mb-3 flex flex-wrap items-center justify-between gap-3", className)}
    >
      <h2 className="text-2xs font-medium tracking-wider text-hint uppercase">{children}</h2>
      {actions !== undefined && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

export function Facts({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <dl
      className={cn(
        "grid grid-cols-[minmax(7rem,auto)_minmax(0,1fr)] gap-x-5 gap-y-3 text-sm",
        className,
      )}
    >
      {children}
    </dl>
  );
}

export function Fact({
  label,
  children,
  mono,
}: {
  label: string;
  children: React.ReactNode;
  mono?: boolean;
}) {
  return (
    <>
      <dt className="text-secondary-text">{label}</dt>
      <dd className={cn("m-0 min-w-0 break-words text-body", mono && "font-mono text-sm")}>
        {children}
      </dd>
    </>
  );
}

export function Mono({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return <span className={cn("font-mono text-sm", className)}>{children}</span>;
}

export function Addresses({
  header,
  className,
  bare,
}: {
  header: string;
  className?: string;
  bare?: boolean;
}) {
  const t = useTranslations();
  const entries = EmailAddress.parseHeaderList(header);
  if (entries.length === 0) return <span className="text-hint">{t("common.dash")}</span>;

  return (
    <span
      className={cn("inline-flex min-w-0 flex-wrap items-baseline gap-x-1.5", className)}
      title={header}
    >
      {entries.map((entry, index) => (
        <span
          // A header that names the same address twice is showing two entries
          // that really are indistinguishable; position is all that is left.
          // biome-ignore lint/suspicious/noArrayIndexKey: nothing else distinguishes them
          key={`${index}-${entry.raw}`}
          className="inline-flex min-w-0 items-baseline gap-1.5"
        >
          <span className="truncate font-mono text-sm">
            {entry.address ?? entry.raw}
            {index < entries.length - 1 && <span className="text-hint">,</span>}
          </span>
          {bare !== true && entry.name !== null && (
            <span className="truncate text-sm text-hint">{entry.name}</span>
          )}
        </span>
      ))}
    </span>
  );
}

export function Disclosure({
  summary,
  children,
  className,
}: {
  summary: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <details className={cn("group", className)}>
      <summary className="flex cursor-pointer list-none items-center gap-1.5 text-xs text-secondary-text transition-colors hover:text-title [&::-webkit-details-marker]:hidden">
        <ChevronRightIcon className="size-3.5 transition-transform group-open:rotate-90" />
        {summary}
      </summary>
      {children}
    </details>
  );
}

const textLinkVariants = cva(
  "inline-flex items-center gap-1.5 transition-colors [&>svg]:size-3.5 [&>svg]:shrink-0",
  {
    variants: {
      variant: {
        default: "text-primary hover:underline",
        quiet: "text-title hover:text-primary hover:underline",
      },
    },
    defaultVariants: { variant: "default" },
  },
);

export function TextLink({
  className,
  variant,
  render,
  ...props
}: useRender.ComponentProps<"a"> & VariantProps<typeof textLinkVariants>) {
  return useRender({
    defaultTagName: "a",
    props: mergeProps<"a">({ className: cn(textLinkVariants({ variant }), className) }, props),
    render,
    state: { slot: "text-link" },
  });
}

const codeBlockVariants = cva(
  "m-0 overflow-x-auto font-mono text-sm leading-relaxed whitespace-pre-wrap",
  {
    variants: {
      variant: {
        plain: "p-4 break-words text-body",
        boxed:
          "rounded-control border border-border bg-muted px-3 py-2.5 break-all text-title select-all",
      },
    },
    defaultVariants: { variant: "plain" },
  },
);

export function CodeBlock({
  className,
  variant,
  children,
  ...props
}: React.ComponentProps<"pre"> & VariantProps<typeof codeBlockVariants>) {
  return (
    <pre className={cn(codeBlockVariants({ variant }), className)} {...props}>
      {children}
    </pre>
  );
}

export function Note({ className, children, ...props }: React.ComponentProps<"p">) {
  return (
    <p
      className={cn("mt-3 max-w-prose text-sm leading-relaxed text-hint", className)}
      {...props}
    >
      {children}
    </p>
  );
}

export function Pager({ to }: { to: string }) {
  const t = useTranslations();
  return (
    <div className="mt-4 flex justify-center">
      <Button render={<Link to={to} />} variant="outline" size="sm">
        {t("common.older")}
      </Button>
    </div>
  );
}

export function ListCard({ children }: { children: React.ReactNode }) {
  return <Card className="overflow-hidden py-0">{children}</Card>;
}

export const COLUMN = {
  primary: "w-full max-w-0",
  fit: "w-px whitespace-nowrap",
} as const;

export type RowAction = {
  readonly label: string;
  readonly icon?: React.ReactNode;
  readonly destructive?: boolean;
  readonly disabled?: boolean;
} & ({ readonly to: string } | { readonly onSelect: () => void });

export function RowActions({
  label,
  actions,
}: {
  label: string;
  actions: readonly RowAction[];
}) {
  const safe = actions.filter((action) => action.destructive !== true);
  const destructive = actions.filter((action) => action.destructive === true);
  if (actions.length === 0) return null;

  const item = (action: RowAction) => (
    <DropdownMenuItem
      key={action.label}
      disabled={action.disabled === true}
      className={action.destructive === true ? "text-danger focus:text-danger" : undefined}
      {...("to" in action ? { render: <Link to={action.to} /> } : { onClick: action.onSelect })}
    >
      {action.icon}
      {action.label}
    </DropdownMenuItem>
  );

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={label}
            className="text-hint hover:text-title"
          />
        }
      >
        <MoreHorizontalIcon className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-44">
        {safe.map(item)}
        {safe.length > 0 && destructive.length > 0 && <DropdownMenuSeparator />}
        {destructive.map(item)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const BANNER_TONE = {
  success: "border-success-border bg-success-bg [&_[data-slot=banner-icon]]:text-success",
  warning: "border-warning-border bg-warning-bg [&_[data-slot=banner-icon]]:text-warning",
  danger: "border-danger-border bg-danger-bg [&_[data-slot=banner-icon]]:text-danger",
  info: "border-info-border bg-info-bg [&_[data-slot=banner-icon]]:text-info",
  neutral: "border-border bg-card [&_[data-slot=banner-icon]]:text-hint",
} as const satisfies Record<Tone, string>;

export function StatusBanner({
  tone,
  icon,
  title,
  children,
  actions,
  className,
}: {
  tone: Tone;
  icon: React.ReactNode;
  title: React.ReactNode;
  children?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
}) {
  return (
    <div
      role="status"
      className={cn(
        "mb-6 flex items-start gap-3 rounded-lg border px-4 py-3",
        BANNER_TONE[tone],
        className,
      )}
    >
      <span data-slot="banner-icon" className="mt-0.5 shrink-0 [&>svg]:size-4">
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="m-0 text-sm font-medium text-title">{title}</p>
        {children !== undefined && (
          <div className="mt-0.5 text-sm leading-relaxed text-secondary-text">{children}</div>
        )}
      </div>
      {actions !== undefined && (
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      )}
    </div>
  );
}

export function CopyValue({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const t = useTranslations();

  return (
    <div className="flex items-start gap-2 rounded-md border border-border bg-muted py-1.5 pr-1.5 pl-3">
      <code className="min-w-0 flex-1 py-0.5 font-mono text-xs leading-relaxed break-all text-body">
        {value}
      </code>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={label}
        title={copied ? t("common.copied") : label}
        onClick={() => {
          void navigator.clipboard.writeText(value).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          });
        }}
        className="shrink-0 text-hint hover:text-title"
      >
        {copied ? <CheckIcon className="text-success" /> : <CopyIcon />}
      </Button>
    </div>
  );
}

export function PrimaryCell({
  to,
  title,
  secondary,
  strong,
}: {
  to: string;
  title: React.ReactNode;
  secondary?: React.ReactNode;
  strong?: boolean;
}) {
  return (
    <Link to={to} className="group block min-w-0">
      <div
        className={cn(
          "truncate group-hover:text-primary group-hover:underline",
          strong === true ? "font-medium text-title" : "text-body",
        )}
      >
        {title}
      </div>
      {secondary !== undefined && (
        <div className="mt-0.5 truncate text-sm text-hint">{secondary}</div>
      )}
    </Link>
  );
}

export function KeyFacts({ children }: { children: React.ReactNode }) {
  return (
    <dl className="mb-6 grid grid-cols-2 gap-x-6 gap-y-4 border-b border-border pb-5 sm:grid-cols-3 lg:grid-cols-4">
      {children}
    </dl>
  );
}

export function KeyFact({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <dt className="mb-1 text-2xs font-medium tracking-wider text-hint uppercase">{label}</dt>
      <dd className="m-0 min-w-0 truncate text-sm text-title">{children}</dd>
    </div>
  );
}

export function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const t = useTranslations();

  return (
    <Button
      variant="ghost"
      size="sm"
      title={value}
      aria-label={label}
      onClick={() => {
        void navigator.clipboard.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
      className="h-auto max-w-full gap-1.5 rounded-control border-border bg-muted px-2 py-1 font-mono text-xs font-normal text-secondary-text hover:text-title"
    >
      <span className="truncate">{value}</span>
      {copied ? (
        <CheckIcon className="size-3.5 shrink-0 text-success" />
      ) : (
        <CopyIcon className="size-3.5 shrink-0 text-hint" />
      )}
      <span className="sr-only">{copied ? t("common.copied") : label}</span>
    </Button>
  );
}

export function SearchForm({
  action,
  value,
  placeholder,
  label,
  keep,
  children,
}: {
  action: string;
  value: string;
  placeholder: string;
  label: string;
  keep?: Readonly<Record<string, string | null>>;
  children?: React.ReactNode;
}) {
  const t = useTranslations();

  return (
    <Form method="get" action={action} className="flex flex-wrap items-center gap-2">
      {Object.entries(keep ?? {}).map(([name, kept]) =>
        kept === null ? null : <input key={name} type="hidden" name={name} value={kept} />,
      )}
      <div className="relative w-64">
        <SearchIcon className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-hint" />
        <Input
          name="q"
          defaultValue={value}
          placeholder={placeholder}
          aria-label={label}
          className="pl-9"
        />
      </div>
      {children}
      <Button type="submit" variant="outline" size="sm">
        {t("common.search")}
      </Button>
      {value !== "" && (
        <Button render={<Link to={action} />} variant="ghost" size="sm">
          {t("common.clear")}
        </Button>
      )}
    </Form>
  );
}

/** The row above a listing: filter tabs on the left, search and actions right. */
export function Toolbar({ children }: { children: React.ReactNode }) {
  return <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-3">{children}</div>;
}

export function FilterTabs({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      {children}
    </div>
  );
}

export function FilterTab({
  to,
  active,
  count,
  children,
}: {
  to: string;
  active: boolean;
  count?: number;
  children: React.ReactNode;
}) {
  return (
    <Button
      render={<Link to={to} />}
      variant="ghost"
      size="sm"
      className={cn(
        "shrink-0",
        active ? "bg-selected font-medium text-title hover:bg-selected" : "text-secondary-text",
      )}
    >
      {children}
      {count !== undefined && count > 0 && (
        <span className="text-xs font-normal text-hint tabular-nums">{count}</span>
      )}
    </Button>
  );
}

export interface TimelineStep {
  readonly id: string;
  readonly tone: Tone;
  readonly title: React.ReactNode;
  readonly at: Date | string | null;
  readonly detail?: React.ReactNode;
  /** A step that has not happened yet. */
  readonly pending?: boolean;
}

const SCOPE_LABEL = {
  "inbox:read": "scope.inboxRead",
  "inbox:write": "scope.inboxWrite",
  "message:read": "scope.messageRead",
  "message:send": "scope.messageSend",
  "message:inject": "scope.messageInject",
  "message:approve": "scope.messageApprove",
  admin: "scope.admin",
} as const satisfies Record<string, MessageKey>;

/** A permission in words, with the API name beside it for people writing code. */
export function ScopeLabel({ scope }: { scope: string }) {
  const t = useTranslations();
  const key = SCOPE_LABEL[scope as keyof typeof SCOPE_LABEL];
  return (
    <span className="inline-flex items-baseline gap-1.5">
      <span>{key === undefined ? scope : t(key)}</span>
      {key !== undefined && <span className="font-mono text-xs text-hint">{scope}</span>}
    </span>
  );
}

export function useActorLabel(): (actor: Actor) => string {
  const t = useTranslations();
  return (actor) => {
    switch (actor.kind) {
      case "admin":
        return t("actor.admin");
      case "system":
        return t("actor.system");
      case "key":
        return actor.name;
      default:
        return actor.raw;
    }
  };
}

export function deliveryTone(type: string): Tone {
  return DELIVERY_TONES[type] ?? "neutral";
}

function sameDay(a: Date | string, b: Date | string | null): boolean {
  if (b === null) return false;
  return new Date(a).toISOString().slice(0, 10) === new Date(b).toISOString().slice(0, 10);
}

export function Timeline({ steps }: { steps: readonly TimelineStep[] }) {
  return (
    <ol className="m-0 list-none p-4">
      {steps.map((step, index) => (
        <li key={step.id} className="relative flex gap-3.5 pb-5 last:pb-0">
          {index < steps.length - 1 && (
            <span
              aria-hidden="true"
              className={cn(
                "absolute top-6 bottom-0 left-[11px] w-px",
                steps[index + 1]?.pending === true
                  ? "border-l border-dashed border-border"
                  : "bg-border",
              )}
            />
          )}
          <span
            aria-hidden="true"
            className={cn(
              "relative mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full border",
              step.pending === true
                ? "border-dashed border-border bg-card text-hint"
                : toneVariants({ tone: step.tone }),
            )}
          >
            {step.pending !== true && <span className="size-1.5 rounded-full bg-current" />}
          </span>
          <div className="flex min-w-0 flex-1 flex-col gap-0.5 pt-0.5">
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span
                className={cn(
                  "text-sm",
                  step.pending === true ? "text-hint" : "font-medium text-title",
                )}
              >
                {step.title}
              </span>
              {step.at !== null && (
                <When
                  value={step.at}
                  className="text-xs"
                  timeOnly={sameDay(
                    step.at,
                    steps.slice(0, index).findLast((s) => s.at !== null)?.at ?? null,
                  )}
                />
              )}
            </div>
            {step.detail !== undefined && step.detail !== null && (
              <div className="min-w-0 text-sm break-words text-secondary-text">
                {step.detail}
              </div>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}

export interface AttachmentChip {
  readonly key: string;
  readonly filename: string;
  readonly bytes: number;
  readonly href: string;
}

export function Attachments({ items }: { items: readonly AttachmentChip[] }) {
  return (
    <ul className="m-0 flex list-none flex-wrap gap-2 border-t border-border p-3">
      {items.map((attachment) => (
        <li key={attachment.key}>
          <a
            href={attachment.href}
            download
            className="flex items-center gap-2 rounded-control border border-border px-2.5 py-1.5 text-sm text-body hover:bg-hover"
          >
            <PaperclipIcon className="size-3.5 text-hint" />
            <span className="max-w-56 truncate">{attachment.filename}</span>
            <span className="text-xs text-hint">
              <Bytes value={attachment.bytes} />
            </span>
            <DownloadIcon className="size-3.5 text-hint" />
          </a>
        </li>
      ))}
    </ul>
  );
}
