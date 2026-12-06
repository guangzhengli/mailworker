import type { CheckStatus, DomainDiagnosis } from "@mailworker/core";
import { can, page } from "@web/app/auth";
import { Button } from "@web/app/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@web/app/components/ui/card";
import { localeFromMatches, type MessageKey, translator } from "@web/app/i18n";
import {
  CopyValue,
  Disclosure,
  Empty,
  Mono,
  Note,
  PageHeader,
  SectionTitle,
  StatusBanner,
  Tag,
  type Tone,
} from "@web/app/ui";
import {
  ArrowRightIcon,
  CheckCircle2Icon,
  CircleAlertIcon,
  CircleIcon,
  InfoIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { Link } from "react-router";
import { useTranslations } from "use-intl";
import type { Route } from "./+types/health";

export const meta: Route.MetaFunction = ({ matches }) => [
  { title: translator(localeFromMatches(matches))("health.pageTitle") },
];

export async function loader({ context, request }: Route.LoaderArgs) {
  return await page(context, request, async ({ caller, container, services, env }) => {
    const now = new Date();
    const admin = can(caller, "admin");

    const [summary, domains, readiness] = await Promise.all([
      admin ? container.dashboard.summary(caller, now, now) : Promise.resolve(null),
      admin ? services.delivery.diagnose(caller) : Promise.resolve(null),
      admin ? container.dashboard.readiness(caller, now) : Promise.resolve(null),
    ]);

    return {
      readiness,
      domains,
      isNew:
        readiness !== null &&
        summary !== null &&
        summary.totalDeliveries === 0 &&
        summary.totalMessages === 0 &&
        (readiness.domains === 0 ||
          readiness.activeInboxes === 0 ||
          readiness.agents === 0 ||
          readiness.activeKeys === 0),
      bindings: {
        sendingConfigured: caller.mode === "test" || env.SEND_EMAIL !== undefined,
        sendingRequired: caller.mode === "live",
        dispatchConfigured: env.DISPATCH_QUEUE !== undefined,
        webhookConfigured: env.WEBHOOK_QUEUE !== undefined,
      },
    };
  });
}

type HealthData = Route.ComponentProps["loaderData"];

function Readiness({ loaderData }: { loaderData: HealthData }) {
  const t = useTranslations();
  const readiness = loaderData.readiness;
  if (!loaderData.isNew || readiness === null) return null;

  const steps = [
    {
      done: readiness.domains > 0,
      title: t("overview.readyDomain"),
      detail: t.rich("overview.readyDomainDetail", {
        mono: (chunks) => <Mono>{chunks}</Mono>,
      }),
      to: "#domains",
    },
    {
      done: readiness.activeInboxes > 0,
      title: t("overview.readyInbox"),
      detail: t("overview.readyInboxDetail"),
      to: "/settings/addresses",
    },
    {
      done: readiness.agents > 0,
      title: t("overview.readyAgent"),
      detail: t("overview.readyAgentDetail"),
      to: "/settings/agents",
    },
    {
      done: readiness.activeKeys > 0,
      title: t("overview.readyKey"),
      detail: t("overview.readyKeyDetail"),
      to: "/settings/agents",
    },
  ];
  const next = steps.find((step) => !step.done) ?? steps[steps.length - 1]!;

  return (
    <Card className="mb-6 border-info-border bg-info-bg/40">
      <CardHeader>
        <CardTitle className="text-base text-title">{t("overview.readyTitle")}</CardTitle>
        <p className="text-sm text-secondary-text">{t("overview.readyDescription")}</p>
      </CardHeader>
      <CardContent className="grid gap-5 md:grid-cols-[minmax(0,1fr)_auto] md:items-end">
        <ol className="grid gap-3 sm:grid-cols-2">
          {steps.map((step) => (
            <li key={step.title} className="flex items-start gap-2.5">
              {step.done ? (
                <CheckCircle2Icon className="mt-0.5 size-4 shrink-0 text-success" />
              ) : (
                <CircleIcon className="mt-0.5 size-4 shrink-0 text-hint" />
              )}
              <span>
                <span className="block text-sm font-medium text-title">{step.title}</span>
                <span className="mt-0.5 block text-xs leading-relaxed text-hint">
                  {step.detail}
                </span>
              </span>
            </li>
          ))}
        </ol>
        <Button render={<Link to={next.to} />} size="sm">
          {t("overview.continueSetup")}
          <ArrowRightIcon />
        </Button>
      </CardContent>
    </Card>
  );
}

const CHECK_TONE: Record<CheckStatus, Tone> = {
  pass: "success",
  warn: "warning",
  fail: "danger",
  unknown: "neutral",
};

const CHECK_STATUS = {
  pass: "diagnostics.status.pass",
  warn: "diagnostics.status.warn",
  fail: "diagnostics.status.fail",
  unknown: "diagnostics.status.unknown",
} as const satisfies Record<CheckStatus, MessageKey>;

type Issue = {
  readonly key: string;
  readonly tone: "danger" | "warning";
  readonly name: string;
  readonly status: string;
  readonly detail: string;
  readonly fix: string | null;
};

type Passing = {
  readonly key: string;
  readonly label: string;
  readonly tone: Tone;
  readonly status: string;
};

/**
 * A fix that contains a record to enter — `Add a TXT record: "v=spf1 …"` —
 * split into the instruction and the value, so the value can be copied whole.
 */
function splitFix(fix: string): { text: string; value: string | null } {
  const match = fix.match(/^(.*?)\s*"([^"]+)"\s*$/);
  if (match === null) return { text: fix, value: null };
  return { text: (match[1] ?? "").replace(/:\s*$/, ""), value: match[2] ?? null };
}

function IssueRow({ issue }: { issue: Issue }) {
  const t = useTranslations();
  const fix = issue.fix === null ? null : splitFix(issue.fix);

  return (
    <li className="flex gap-3 px-4 py-3.5">
      <span className="w-20 shrink-0 pt-px">
        <span className="block text-sm font-medium text-title">{issue.name}</span>
        <Tag tone={issue.tone} className="mt-1">
          {issue.status}
        </Tag>
      </span>
      {/* A check's detail and fix are `mailworker doctor`'s own output, verbatim
          in both locales: a translated detail is one the reader cannot match
          against the terminal they are about to run it in. */}
      <div className="min-w-0 flex-1">
        <p className="m-0 text-sm text-body">{issue.detail}</p>
        {fix !== null && (
          <div className="mt-2 flex flex-col gap-1.5">
            <p className="m-0 text-sm text-secondary-text">
              <span className="font-medium text-title">{t("health.fix")}</span> {fix.text}
            </p>
            {fix.value !== null && (
              <CopyValue value={fix.value} label={t("health.copyRecord")} />
            )}
          </div>
        )}
      </div>
    </li>
  );
}

function IssueGroup({ title, issues }: { title: React.ReactNode; issues: readonly Issue[] }) {
  return (
    <Card className="gap-0 overflow-hidden py-0">
      <CardHeader className="border-b py-3 [--card-spacing:--spacing(4)]">
        <CardTitle className="text-sm text-title">{title}</CardTitle>
      </CardHeader>
      <ul className="m-0 list-none divide-y divide-border p-0">
        {issues.map((issue) => (
          <IssueRow key={issue.key} issue={issue} />
        ))}
      </ul>
    </Card>
  );
}

function checkIssues(label: (status: CheckStatus) => string, diagnosis: DomainDiagnosis) {
  return diagnosis.checks
    .filter((check) => check.status === "fail" || check.status === "warn")
    .map(
      (check): Issue => ({
        key: `${diagnosis.domain}:${check.name}`,
        tone: check.status === "fail" ? "danger" : "warning",
        name: check.name,
        status: label(check.status),
        detail: check.detail,
        fix: check.fix ?? null,
      }),
    );
}

export default function Health({ loaderData }: Route.ComponentProps) {
  const t = useTranslations();
  const { bindings, domains } = loaderData;

  const bindingIssues: Issue[] = [
    ...(bindings.sendingConfigured
      ? []
      : [
          {
            key: "binding:sending",
            tone: "danger" as const,
            name: t("overview.healthSending"),
            status: t("overview.healthMissing"),
            detail: t("overview.healthSendingDetail"),
            fix: t("health.sendingFix"),
          },
        ]),
    ...(bindings.dispatchConfigured
      ? []
      : [
          {
            key: "binding:dispatch",
            tone: "danger" as const,
            name: t("overview.healthDispatch"),
            status: t("overview.healthMissing"),
            detail: t("overview.healthDispatchDetail"),
            fix: t("health.dispatchFix"),
          },
        ]),
  ];
  const domainIssues = (domains ?? [])
    .map((diagnosis) => ({
      domain: diagnosis.domain,
      issues: checkIssues((status) => t(CHECK_STATUS[status]), diagnosis),
    }))
    .filter((entry) => entry.issues.length > 0);
  const issueCount =
    bindingIssues.length +
    domainIssues.reduce((total, entry) => total + entry.issues.length, 0);
  const failing =
    bindingIssues.length > 0 ||
    domainIssues.some((entry) => entry.issues.some((issue) => issue.tone === "danger"));

  const bindingRows: Passing[] = [
    {
      key: "binding:sending",
      label: t("overview.healthSending"),
      tone: bindings.sendingConfigured ? "success" : "danger",
      status: bindings.sendingRequired
        ? t("overview.healthReady")
        : t("health.notNeededInTest"),
    },
    {
      key: "binding:dispatch",
      label: t("overview.healthDispatch"),
      tone: "success",
      status: t("overview.healthReady"),
    },
    {
      key: "binding:webhooks",
      label: t("overview.healthWebhooks"),
      tone: bindings.webhookConfigured ? "success" : "neutral",
      status: bindings.webhookConfigured
        ? t("overview.healthReady")
        : t("overview.healthOptional"),
    },
  ];
  const passing: Passing[] = [
    ...bindingRows,
    ...(domains ?? []).flatMap((diagnosis) =>
      diagnosis.checks
        .filter((check) => check.status === "pass" || check.status === "unknown")
        .map(
          (check): Passing => ({
            key: `${diagnosis.domain}:${check.name}`,
            label: `${diagnosis.domain} · ${check.name}`,
            tone: CHECK_TONE[check.status],
            status: t(CHECK_STATUS[check.status]),
          }),
        ),
    ),
  ].filter((item) => !bindingIssues.some((issue) => issue.key === item.key));

  const verdict =
    issueCount > 0 ? (
      <StatusBanner
        tone={failing ? "danger" : "warning"}
        icon={failing ? <CircleAlertIcon /> : <TriangleAlertIcon />}
        title={t("health.issues", { count: issueCount })}
      >
        {t("health.issuesDetail")}
      </StatusBanner>
    ) : domains !== null && domains.length === 0 ? (
      <StatusBanner tone="info" icon={<InfoIcon />} title={t("health.noDomainsTitle")}>
        {t.rich("diagnostics.noDomains", { mono: (chunks) => <Mono>{chunks}</Mono> })}
      </StatusBanner>
    ) : (
      <StatusBanner tone="success" icon={<CheckCircle2Icon />} title={t("health.allClear")}>
        {domains === null
          ? t("overview.healthLimitedDetail")
          : t("health.allClearDetail", { count: domains.length })}
      </StatusBanner>
    );

  return (
    <>
      <PageHeader title={t("health.title")} description={t("health.description")} />

      <Readiness loaderData={loaderData} />

      {verdict}

      {issueCount > 0 && (
        <section id="domains" className="flex scroll-mt-6 flex-col gap-4">
          <SectionTitle className="mt-0 mb-0">{t("health.needsAttention")}</SectionTitle>
          {bindingIssues.length > 0 && (
            <IssueGroup title={t("health.workerBindings")} issues={bindingIssues} />
          )}
          {domainIssues.map((entry) => (
            <IssueGroup
              key={entry.domain}
              title={<Mono className="text-base">{entry.domain}</Mono>}
              issues={entry.issues}
            />
          ))}
        </section>
      )}

      {passing.length > 0 && (
        <Card className="mt-6 py-3">
          <CardContent className="[--card-spacing:--spacing(4)]">
            <Disclosure
              summary={
                <span className="text-sm text-secondary-text">
                  {t("health.passing", { count: passing.length })}
                </span>
              }
            >
              <ul className="m-0 mt-3 list-none divide-y divide-border border-t border-border p-0">
                {passing.map((item) => (
                  <li key={item.key} className="flex items-center justify-between gap-4 py-2">
                    <span className="truncate text-sm text-body">{item.label}</span>
                    <Tag tone={item.tone}>{item.status}</Tag>
                  </li>
                ))}
              </ul>
            </Disclosure>
          </CardContent>
        </Card>
      )}

      {domains === null && (
        <Card className="mt-6 py-0">
          <Empty>{t("diagnostics.adminOnly")}</Empty>
        </Card>
      )}

      <Note className="mt-6">
        {t.rich("diagnostics.note", { em: (chunks) => <em>{chunks}</em> })}
      </Note>
    </>
  );
}
