import { type DeliveryEventType, Ulid } from "@mailworker/core";
import { agentNames, describeActor } from "@web/app/actors.server";
import { page } from "@web/app/auth";
import { capabilitiesOf } from "@web/app/capabilities";
import { BodyViewer } from "@web/app/components/body-viewer";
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
import { Card, CardContent } from "@web/app/components/ui/card";
import { bucketOf, nextStepFor, useHeldReason } from "@web/app/deliveries";
import { deliveryHistory } from "@web/app/delivery-history";
import { localeFromMatches, type MessageKey, translator } from "@web/app/i18n";
import { localeFromRequest } from "@web/app/i18n/locale.server";
import {
  Attachments,
  CopyButton,
  Disclosure,
  deliveryTone,
  Fact,
  Facts,
  ListCard,
  Mono,
  PageHeader,
  SectionTitle,
  StatusBanner,
  StatusTag,
  Timeline,
  type TimelineStep,
  useActorLabel,
  When,
} from "@web/app/ui";
import {
  CheckIcon,
  ClockIcon,
  RotateCcwIcon,
  ShieldIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useEffect } from "react";
import { Form, Link, useLocation, useNavigate } from "react-router";
import { toast } from "sonner";
import { useTranslations } from "use-intl";
import type { Route } from "./+types/delivery";

export async function loader({ context, request, params }: Route.LoaderArgs) {
  return await page(context, request, async ({ caller, services, container }) => {
    const id = Ulid.parse(params.id);
    const { delivery, events } = await services.delivery.timeline(caller, id);

    const preview = await services.delivery.preview(caller, id).catch(() => null);
    const sentCopy =
      delivery.messageId === null
        ? null
        : await services.mailbox.getMessage(caller, delivery.messageId).catch(() => null);
    const history = deliveryHistory(delivery, events, sentCopy?.sentAt ?? null);
    const subjects = new Set(
      history.flatMap((step) =>
        (step.kind === "approved" || step.kind === "rejected" || step.kind === "resolved") &&
        step.by !== null
          ? [step.by]
          : [],
      ),
    );
    const actors = Object.fromEntries(
      await Promise.all(
        [...subjects].map(
          async (subject) =>
            [subject, await describeActor(container, caller, subject)] as const,
        ),
      ),
    );

    const agent =
      delivery.identityId === null
        ? null
        : ((await agentNames(container, caller)).get(delivery.identityId) ?? null);

    return {
      delivery,
      history,
      actors,
      agent,
      mode: caller.mode,
      mayApprove: capabilitiesOf(caller).mayApprove,
      preview:
        preview === null
          ? null
          : {
              subject: preview.subject,
              from: preview.from,
              to: [...preview.to],
              cc: [...preview.cc],
              bcc: [...preview.bcc],
              text: preview.text,
              hasHtml: preview.html !== null && preview.html.length > 0,
              attachments: [...preview.attachments],
            },
    };
  });
}

export const meta: Route.MetaFunction = ({ matches }) => [
  {
    title: translator(localeFromMatches(matches))("delivery.pageTitle"),
  },
];

export async function action({ context, request, params }: Route.ActionArgs) {
  return await page(context, request, async ({ caller, services }) => {
    const id = Ulid.parse(params.id);
    const form = await request.formData();
    const intent = form.get("intent");
    if (intent === "resolve") {
      await services.delivery.resolve(caller, id);
      return { done: "resolved" as const };
    }
    if (intent === "reopen") {
      await services.delivery.reopen(caller, id);
      return { done: "reopened" as const };
    }
    if (intent === "reject") {
      const reason = translator(localeFromRequest(request))("approvals.rejectReason");
      await services.delivery.reject(caller, id, reason);
      return { done: "rejected" as const };
    }
    await services.delivery.approve(caller, id);
    return { done: "approved" as const };
  });
}

const EVENT_LABEL = {
  delivered: "status.delivered",
  deferred: "status.deferred",
  bounced: "status.bounced",
  complained: "status.complained",
  failed: "status.failed",
  rejected: "status.rejected",
} as const satisfies Record<DeliveryEventType, MessageKey>;

const WAITING_LABEL = {
  approval: "history.waitingApproval",
  send: "history.waitingSend",
  result: "history.waitingResult",
} as const satisfies Record<string, MessageKey>;

export default function DeliveryPage({ loaderData, actionData, params }: Route.ComponentProps) {
  const { delivery, history, actors, agent, mayApprove, preview, mode } = loaderData;
  const actorLabel = useActorLabel();
  const heldReason = useHeldReason();
  const who = (subject: string | null) => {
    const actor = subject === null ? undefined : actors[subject];
    return actor === undefined ? null : actorLabel(actor);
  };
  const t = useTranslations();
  const location = useLocation();
  const navigate = useNavigate();
  const pending = delivery.status === "pending_approval";
  const nextStep = nextStepFor(delivery.status);
  const problem = pending ? null : (delivery.rejectReason ?? delivery.lastError);
  const recipients = delivery.recipients.join(", ");
  const rejectedByReviewer = delivery.status === "rejected" && delivery.rejectReason !== null;
  const isIssue = bucketOf(delivery.status) === "problem";

  useEffect(() => {
    const search = new URLSearchParams(location.search);
    if (search.get("sent") !== "1") return;

    toast.success(t("compose.sent"));
    search.delete("sent");
    void navigate(
      {
        pathname: location.pathname,
        search: search.size === 0 ? "" : `?${search.toString()}`,
      },
      { replace: true, preventScrollReset: true },
    );
  }, [location.pathname, location.search, navigate, t]);

  useEffect(() => {
    if (actionData?.done === "approved") toast.success(t("approvals.approved"));
    if (actionData?.done === "rejected") toast.success(t("approvals.rejected"));
    if (actionData?.done === "resolved") toast.success(t("issues.resolvedOne"));
    if (actionData?.done === "reopened") toast.success(t("issues.reopenedOne"));
  }, [actionData, t]);

  const sender =
    agent !== null
      ? agent
      : delivery.source === "console"
        ? t("sent.byConsole")
        : t("sent.byAgent");

  const steps: TimelineStep[] = history.map((step, index) => {
    const id = `${index}:${step.kind}`;
    switch (step.kind) {
      case "created":
        return {
          id,
          tone: "neutral",
          at: step.at,
          title: t("history.created", { actor: sender }),
        };
      case "held":
        return {
          id,
          tone: "warning",
          at: step.at,
          title: t("history.held"),
          ...(step.reason === null ? {} : { detail: heldReason(step.reason) }),
        };
      case "approved":
        return {
          id,
          tone: "success",
          at: step.at,
          title:
            who(step.by) === null
              ? t("history.approvedUnknown")
              : t("history.approved", { actor: who(step.by) ?? "" }),
        };
      case "rejected":
        return {
          id,
          tone: "danger",
          at: step.at,
          title:
            who(step.by) === null
              ? t("history.rejected")
              : t("history.rejectedBy", { actor: who(step.by) ?? "" }),
          detail: step.reason,
        };
      case "resolved":
        return {
          id,
          tone: "neutral",
          at: step.at,
          title:
            who(step.by) === null
              ? t("history.resolved")
              : t("history.resolvedBy", { actor: who(step.by) ?? "" }),
        };
      case "submitted":
        return { id, tone: "info", at: step.at, title: t("history.submitted") };
      case "failed":
        return {
          id,
          tone: "danger",
          at: step.at,
          title: history.some((one) => one.kind === "submitted")
            ? t("status.failed")
            : t("history.failed"),
          ...(step.reason === null ? {} : { detail: step.reason }),
        };
      case "event": {
        const { event } = step;
        const detail =
          event.recipient === null && event.smtpResponse === null ? undefined : (
            <>
              {event.recipient !== null && <Mono>{event.recipient} </Mono>}
              {event.smtpCode !== null && <>[{event.smtpCode}] </>}
              {event.smtpResponse}
            </>
          );
        return {
          id,
          tone: deliveryTone(event.type),
          at: step.at,
          title:
            event.type in EVENT_LABEL
              ? t(EVENT_LABEL[event.type as DeliveryEventType])
              : event.type,
          ...(detail === undefined ? {} : { detail }),
        };
      }
      default:
        return {
          id,
          tone: "neutral",
          at: null,
          pending: true,
          title: t(WAITING_LABEL[step.for]),
        };
    }
  });

  const message =
    preview === null ? null : (
      <Card className="gap-0 overflow-hidden py-0">
        <dl className="m-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 border-b border-border px-5 py-3.5 text-sm">
          <HeaderRow label={t("field.from")} value={preview.from} />
          <HeaderRow label={t("compose.to")} value={preview.to.join(", ")} />
          {preview.cc.length > 0 && (
            <HeaderRow label={t("compose.cc")} value={preview.cc.join(", ")} />
          )}
          {preview.bcc.length > 0 && (
            <HeaderRow label={t("compose.bcc")} value={preview.bcc.join(", ")} />
          )}
        </dl>
        <BodyViewer
          src={`/deliveries/${params.id}/body`}
          hasHtml={preview.hasHtml}
          text={preview.text}
        />
        {preview.attachments.length > 0 && (
          <Attachments
            items={preview.attachments.map((attachment, index) => ({
              key: `${index}:${attachment.filename}`,
              filename: attachment.filename,
              bytes: attachment.bytes,
              href: `/deliveries/${params.id}/attachments/${index}`,
            }))}
          />
        )}
      </Card>
    );

  return (
    <>
      <PageHeader
        back={
          pending && loaderData.mayApprove
            ? { to: "/approvals", label: t("nav.approvals") }
            : { to: "/deliveries", label: t("delivery.all") }
        }
        title={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {preview === null || preview.subject === "" ? (
              <span className="text-hint italic">{t("common.noSubject")}</span>
            ) : (
              preview.subject
            )}
            <StatusTag status={delivery.status} />
          </span>
        }
        description={
          <>
            <span className="text-body">{sender}</span>
            <span className="text-hint"> · </span>
            <When value={delivery.createdAt} />
          </>
        }
      >
        {delivery.messageId !== null && (
          <Button
            render={<Link to={`/mail/${delivery.messageId}?view=sent`} />}
            variant="outline"
            size="sm"
          >
            {t("delivery.viewSentCopy")}
          </Button>
        )}
        {isIssue && mayApprove && (
          <Form method="post">
            <input
              type="hidden"
              name="intent"
              value={delivery.resolvedAt === null ? "resolve" : "reopen"}
            />
            <Button type="submit" variant="outline" size="sm">
              {delivery.resolvedAt === null ? <CheckIcon /> : <RotateCcwIcon />}
              {delivery.resolvedAt === null ? t("issues.resolve") : t("issues.reopen")}
            </Button>
          </Form>
        )}
        {pending && mayApprove && (
          <>
            <AlertDialog>
              <AlertDialogTrigger render={<Button variant="outline" size="sm" />}>
                {t("approvals.reject")}
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{t("approvals.rejectTitle")}</AlertDialogTitle>
                  <AlertDialogDescription>
                    {t("approvals.rejectBody", { recipients })}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
                  <Form method="post">
                    <input type="hidden" name="intent" value="reject" />
                    <AlertDialogAction
                      render={
                        <Button type="submit" variant="destructive">
                          {t("approvals.rejectConfirm")}
                        </Button>
                      }
                    />
                  </Form>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
            {mode === "live" ? (
              <AlertDialog>
                <AlertDialogTrigger render={<Button size="sm" />}>
                  {t("approvals.approve")}
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>{t("delivery.approveTitle")}</AlertDialogTitle>
                    <AlertDialogDescription>
                      {t("delivery.approveBody", { recipients })}
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
                    <Form method="post">
                      <AlertDialogAction render={<Button type="submit" />}>
                        {t("delivery.approveConfirm")}
                      </AlertDialogAction>
                    </Form>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            ) : (
              <Form method="post">
                <Button type="submit" size="sm">
                  {t("approvals.approve")}
                </Button>
              </Form>
            )}
          </>
        )}
      </PageHeader>

      {pending && delivery.lastError !== null && (
        <StatusBanner tone="neutral" icon={<ShieldIcon />} title={t("delivery.heldTitle")}>
          {heldReason(delivery.lastError)}
        </StatusBanner>
      )}

      {!pending && !rejectedByReviewer && (problem !== null || nextStep !== null) && (
        <StatusBanner
          tone={isIssue ? (delivery.resolvedAt === null ? "danger" : "neutral") : "warning"}
          icon={bucketOf(delivery.status) === "problem" ? <TriangleAlertIcon /> : <ClockIcon />}
          title={problem ?? (nextStep === null ? "" : t(nextStep))}
        >
          {problem !== null && nextStep !== null ? t(nextStep) : undefined}
        </StatusBanner>
      )}

      {pending ? (
        message
      ) : (
        <>
          <SectionTitle>{t("delivery.timeline")}</SectionTitle>
          <ListCard>
            <Timeline steps={steps} />
          </ListCard>
          {message !== null && (
            <>
              <SectionTitle>{t("delivery.message")}</SectionTitle>
              {message}
            </>
          )}
        </>
      )}

      <Card className="mt-8">
        <CardContent>
          <Disclosure summary={t("delivery.technical")}>
            <Facts className="mt-3 border-t border-border pt-3">
              <Fact label={t("delivery.id")}>
                <CopyButton value={delivery.id} label={t("common.copyId")} />
              </Fact>
              <Fact label={t("delivery.wireStatus")} mono>
                {delivery.status}
              </Fact>
              <Fact label={t("field.attempts")}>
                <span className="tabular-nums">{delivery.attempts}</span>
              </Fact>
              <Fact label={t("delivery.providerId")} mono>
                {delivery.providerMessageId ?? (
                  <span className="text-hint">{t("common.dash")}</span>
                )}
              </Fact>
              <Fact label={t("delivery.idempotencyKey")} mono>
                {delivery.idempotencyKey ?? (
                  <span className="text-hint">{t("common.dash")}</span>
                )}
              </Fact>
              {delivery.approvedBy !== null && (
                <Fact label={t("delivery.approvedBy")}>
                  {who(delivery.approvedBy) ?? <Mono>{delivery.approvedBy}</Mono>}{" "}
                  <When value={delivery.approvedAt} />
                </Fact>
              )}
              {Object.keys(delivery.metadata).length > 0 && (
                <Fact label={t("delivery.metadata")}>
                  <span className="flex flex-wrap gap-x-3 gap-y-1">
                    {Object.entries(delivery.metadata).map(([key, value]) => (
                      <Mono key={key} className="text-sm">
                        {key}={value}
                      </Mono>
                    ))}
                  </span>
                </Fact>
              )}
              <Fact label={t("delivery.statusChanged")}>
                <When value={delivery.statusChangedAt} />
              </Fact>
            </Facts>
          </Disclosure>
        </CardContent>
      </Card>
    </>
  );
}

function HeaderRow({ label, value }: { label: string; value: string | null }) {
  return (
    <>
      <dt className="text-hint">{label}</dt>
      <dd className="m-0 min-w-0 break-words text-body">{value ?? "—"}</dd>
    </>
  );
}
