import { isDomainError, Ulid } from "@mailworker/core";
import { agentNames } from "@web/app/actors.server";
import { page } from "@web/app/auth";
import { capabilitiesOf } from "@web/app/capabilities";
import { useCompose } from "@web/app/components/compose-panel";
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
import { useHeldReason } from "@web/app/deliveries";
import { isErrorCode, localeFromMatches, translator } from "@web/app/i18n";
import { localeFromRequest } from "@web/app/i18n/locale.server";
import { Callout, Empty, ListCard, PageHeader, Pager, Relative, RowActions } from "@web/app/ui";
import {
  ArrowRightIcon,
  MessagesSquareIcon,
  PaperclipIcon,
  PenLineIcon,
  ShieldIcon,
} from "lucide-react";
import { useEffect } from "react";
import { Form, Link, useNavigation } from "react-router";
import { toast } from "sonner";
import { useTranslations } from "use-intl";
import type { Route } from "./+types/approvals";

export const meta: Route.MetaFunction = ({ matches }) => [
  { title: translator(localeFromMatches(matches))("approvals.pageTitle") },
];

export async function loader({ context, request }: Route.LoaderArgs) {
  return await page(context, request, async ({ caller, services, container }) => {
    const url = new URL(request.url);
    const cursor = url.searchParams.get("cursor");

    const [held, identityNames] = await Promise.all([
      services.delivery.list(caller, {
        status: "pending_approval",
        order: "asc",
        ...(cursor === null ? {} : { cursor: Ulid.parse(cursor) }),
      }),
      agentNames(container, caller),
    ]);

    const previews = await Promise.all(
      held.items.map(async (delivery) => {
        const preview = await services.delivery.preview(caller, delivery.id).catch(() => null);
        return {
          id: delivery.id,
          recipients: delivery.recipients,
          createdAt: delivery.createdAt,
          identityId: delivery.identityId,
          agent:
            delivery.identityId === null
              ? null
              : (identityNames.get(delivery.identityId) ?? delivery.identityId),
          // For a held send, `lastError` is the reason it was held.
          heldBecause: delivery.lastError,
          subject: preview?.subject ?? null,
          from: preview?.from ?? null,
          to: preview === null ? [] : [...preview.to],
          cc: preview === null ? [] : [...preview.cc],
          bcc: preview === null ? [] : [...preview.bcc],
          replyTo: preview?.replyTo ?? null,
          inReplyToMessageId: preview?.inReplyToMessageId ?? null,
          text: preview?.text ?? null,
          hasHtml: (preview?.html ?? "") !== "",
          attachmentCount: preview?.attachments.length ?? 0,
        };
      }),
    );

    return {
      held: previews,
      cursor: held.cursor,
      mayApprove: capabilitiesOf(caller).mayApprove,
      mode: caller.mode,
    };
  });
}

export async function action({ context, request }: Route.ActionArgs) {
  return await page(context, request, async ({ caller, services }) => {
    const form = await request.formData();
    const id = Ulid.parse(String(form.get("id")));

    try {
      if (form.get("intent") === "reject") {
        const locale = localeFromRequest(request);
        await services.delivery.reject(
          caller,
          id,
          translator(locale)("approvals.rejectReason"),
        );
        return { done: "rejected" as const, id, error: null };
      }

      await services.delivery.approve(caller, id);
      return { done: "approved" as const, id, error: null };
    } catch (error) {
      // Someone else may have decided it first; say so without leaving the queue.
      if (isDomainError(error)) {
        return { done: null, id, error: { code: error.code, message: error.message } };
      }
      throw error;
    }
  });
}

export default function Approvals({ loaderData, actionData }: Route.ComponentProps) {
  const t = useTranslations();

  useEffect(() => {
    if (actionData === undefined) return;
    if (actionData.done === "approved") toast.success(t("approvals.approved"));
    if (actionData.done === "rejected") toast.success(t("approvals.rejected"));
    if (actionData.error !== null) {
      toast.error(
        isErrorCode(actionData.error.code)
          ? t(`errors.${actionData.error.code}`)
          : actionData.error.message,
      );
    }
  }, [actionData, t]);

  return (
    <>
      <PageHeader title={t("approvals.title")} description={t("approvals.description")} />

      {!loaderData.mayApprove && (
        <Callout tone="info" className="mb-4">
          {t("approvals.cannotApprove")}
        </Callout>
      )}

      <ListCard>
        {loaderData.held.length === 0 ? (
          <Empty>{t("approvals.empty")}</Empty>
        ) : (
          <ul className="divide-y divide-border">
            {loaderData.held.map((held) => (
              <HeldRow
                key={held.id}
                held={held}
                mayApprove={loaderData.mayApprove}
                live={loaderData.mode === "live"}
              />
            ))}
          </ul>
        )}
      </ListCard>

      {loaderData.cursor !== null && <Pager to={`/approvals?cursor=${loaderData.cursor}`} />}
    </>
  );
}

type Held = Route.ComponentProps["loaderData"]["held"][number];

function HeldRow({
  held,
  mayApprove,
  live,
}: {
  held: Held;
  mayApprove: boolean;
  live: boolean;
}) {
  const t = useTranslations();
  const busy = useNavigation().state !== "idle";
  const heldReason = useHeldReason();
  const compose = useCompose();
  const recipients = held.recipients.join(", ");

  const editAndSend = () =>
    compose.open({
      from: held.from ?? "",
      to: held.to.join(", "),
      cc: held.cc.join(", "),
      bcc: held.bcc.join(", "),
      ...(held.replyTo === null ? {} : { replyTo: held.replyTo }),
      subject: held.subject ?? "",
      text: held.text ?? "",
      ...(held.inReplyToMessageId === null
        ? {}
        : { inReplyToMessageId: held.inReplyToMessageId }),
      replacesDeliveryId: held.id,
      notices: [
        ...(held.attachmentCount > 0
          ? [t("compose.notice.attachments", { count: held.attachmentCount })]
          : []),
        ...(held.hasHtml ? [t("compose.notice.html")] : []),
      ],
    });

  const approveForm = (
    <Form method="post">
      <input type="hidden" name="id" value={held.id} />
      {live ? (
        <AlertDialogAction render={<Button type="submit" disabled={busy} />}>
          {t("approvals.approveLiveConfirm")}
        </AlertDialogAction>
      ) : (
        <Button type="submit" variant="outline" size="sm" disabled={busy}>
          {t("approvals.approve")}
        </Button>
      )}
    </Form>
  );

  return (
    <li className="flex gap-4 px-4 py-3.5">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-3">
          <Link
            to={`/deliveries/${held.id}`}
            className="min-w-0 truncate font-medium text-title hover:underline"
          >
            {held.subject === null || held.subject === ""
              ? t("common.noSubject")
              : held.subject}
          </Link>
          {held.attachmentCount > 0 && (
            <span className="flex shrink-0 items-center gap-1 text-xs text-hint tabular-nums">
              <PaperclipIcon className="size-3.5" />
              {held.attachmentCount}
            </span>
          )}
          <Relative value={held.createdAt} className="shrink-0 text-xs" />
        </div>

        <div className="mt-0.5 truncate text-xs text-secondary-text">
          <span className="text-body">{held.agent ?? t("sent.byAgent")}</span>
          {held.from !== null && <span> · {held.from}</span>}
          <span className="text-hint"> → </span>
          {recipients}
        </div>

        {held.text !== null && held.text.trim() !== "" && (
          <p className="mt-1.5 line-clamp-2 text-sm text-secondary-text">
            {held.text.replaceAll(/\s+/g, " ").trim()}
          </p>
        )}

        {held.heldBecause !== null && (
          <p className="mt-1.5 flex items-center gap-1.5 text-xs text-hint">
            <ShieldIcon className="size-3.5 shrink-0" />
            <span className="truncate">{heldReason(held.heldBecause)}</span>
          </p>
        )}
      </div>

      <div className="flex shrink-0 items-center gap-2 self-center">
        {mayApprove && (
          <>
            <AlertDialog>
              <AlertDialogTrigger
                render={<Button variant="outline" size="sm" disabled={busy} />}
              >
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
                    <input type="hidden" name="id" value={held.id} />
                    <AlertDialogAction
                      render={
                        <Button type="submit" variant="destructive" disabled={busy}>
                          {t("approvals.rejectConfirm")}
                        </Button>
                      }
                    />
                  </Form>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>

            {live ? (
              <AlertDialog>
                <AlertDialogTrigger
                  render={<Button variant="outline" size="sm" disabled={busy} />}
                >
                  {t("approvals.approve")}
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>{t("approvals.approveLiveTitle")}</AlertDialogTitle>
                    <AlertDialogDescription>
                      {t("approvals.approveLiveBody", { recipients })}
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>{t("common.cancel")}</AlertDialogCancel>
                    {approveForm}
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            ) : (
              approveForm
            )}
          </>
        )}

        <RowActions
          label={t("approvals.actions")}
          actions={[
            ...(mayApprove && compose.available && held.from !== null
              ? [
                  {
                    label: t("approvals.editAndSend"),
                    icon: <PenLineIcon />,
                    onSelect: editAndSend,
                  },
                ]
              : []),
            {
              label: t("approvals.openDetail"),
              icon: <ArrowRightIcon />,
              to: `/deliveries/${held.id}`,
            },
            ...(held.inReplyToMessageId === null
              ? []
              : [
                  {
                    label: t("approvals.openThread"),
                    icon: <MessagesSquareIcon />,
                    to: `/mail/${held.inReplyToMessageId}?view=all`,
                  },
                ]),
          ]}
        />
      </div>
    </li>
  );
}
