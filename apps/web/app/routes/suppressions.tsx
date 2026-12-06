import type { SuppressionReason } from "@mailworker/core";
import { EmailAddress } from "@mailworker/core";
import { can, page } from "@web/app/auth";
import { Button } from "@web/app/components/ui/button";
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
import { COLUMN, Empty, ListCard, PageHeader, Relative, RowActions, Tag } from "@web/app/ui";
import { BanIcon, PlusIcon, UndoIcon } from "lucide-react";
import { useState } from "react";
import { Form, useSubmit } from "react-router";
import { useTranslations } from "use-intl";
import type { Route } from "./+types/suppressions";

export const meta: Route.MetaFunction = ({ matches }) => [
  { title: translator(localeFromMatches(matches))("suppressions.pageTitle") },
];

export async function loader({ context, request }: Route.LoaderArgs) {
  return await page(context, request, async ({ caller, services }) => {
    return {
      entries: await services.delivery.listSuppressions(caller),
      maySuppress: can(caller, "message:send"),
      mayRemove: can(caller, "admin"),
    };
  });
}

export async function action({ context, request }: Route.ActionArgs) {
  return await page(context, request, async ({ caller, services }) => {
    const form = await request.formData();
    const address = EmailAddress.parse(String(form.get("address") ?? ""));

    if (form.get("intent") === "remove") {
      await services.delivery.unsuppress(caller, address);
      return { removed: address };
    }

    await services.delivery.suppress(caller, {
      address,
      reason: String(
        form.get("reason") ?? "manual",
      ) as SuppressionReason satisfies SuppressionReason,
      source: "local",
    });
    return { removed: null };
  });
}

/**
 * The reasons the form offers, in the wire vocabulary with localized presentation.
 */
const REASONS = ["manual", "complaint", "hard_bounce", "soft_bounce"] as const;

const REASON_KEYS = {
  manual: "suppressions.reason.manual",
  hard_bounce: "suppressions.reason.hard_bounce",
  soft_bounce: "suppressions.reason.soft_bounce",
  complaint: "suppressions.reason.complaint",
} as const satisfies Record<(typeof REASONS)[number], MessageKey>;

/** Only the non-default source is worth a word; a local entry is the norm. */
const SYNCED_SOURCE = "cf_sync";

/** Bounces are a fact about the address; manual entries are a decision about it. */
const REASON_TONES = {
  hard_bounce: "danger",
  soft_bounce: "warning",
  complaint: "danger",
  manual: "neutral",
} as const;

function SuppressDialog({ reasonItems }: { reasonItems: Record<string, string> }) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" />}>
        <PlusIcon />
        {t("suppressions.suppress")}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("suppressions.dialogTitle")}</DialogTitle>
          <DialogDescription>{t("suppressions.dialogDescription")}</DialogDescription>
        </DialogHeader>
        <Form method="post" className="flex flex-col gap-4" onSubmit={() => setOpen(false)}>
          <div className="flex flex-col gap-2">
            <Label htmlFor="address">{t("field.address")}</Label>
            <Input
              id="address"
              name="address"
              type="email"
              placeholder="someone@example.com"
              required
              autoFocus
              className="font-mono"
            />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="reason">{t("field.reason")}</Label>
            <Select name="reason" defaultValue="manual" items={reasonItems}>
              <SelectTrigger id="reason" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {REASONS.map((reason) => (
                  <SelectItem key={reason} value={reason}>
                    {t(REASON_KEYS[reason])}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {t("common.cancel")}
            </DialogClose>
            <Button type="submit">{t("suppressions.suppress")}</Button>
          </DialogFooter>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

export default function Suppressions({ loaderData }: Route.ComponentProps) {
  const { entries, maySuppress, mayRemove } = loaderData;
  const t = useTranslations();
  const submit = useSubmit();

  const reasonItems = Object.fromEntries(
    REASONS.map((reason) => [reason, t(REASON_KEYS[reason])]),
  );

  return (
    <>
      <PageHeader title={t("suppressions.title")} description={t("suppressions.description")}>
        {maySuppress && <SuppressDialog reasonItems={reasonItems} />}
      </PageHeader>

      <ListCard>
        {entries.length === 0 ? (
          <Empty icon={<BanIcon />}>{t("suppressions.empty")}</Empty>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className={COLUMN.primary}>{t("field.address")}</TableHead>
                <TableHead className={COLUMN.fit}>{t("field.reason")}</TableHead>
                <TableHead className={COLUMN.fit}>{t("field.since")}</TableHead>
                {mayRemove && <TableHead className={COLUMN.fit} />}
              </TableRow>
            </TableHeader>
            <TableBody>
              {entries.map((entry) => (
                <TableRow key={entry.address}>
                  <TableCell className={COLUMN.primary}>
                    <div className="truncate font-mono text-sm text-title">{entry.address}</div>
                    {entry.source === SYNCED_SOURCE && (
                      <div className="mt-0.5 truncate text-sm text-hint">
                        {t("suppressions.source.cf_sync")}
                      </div>
                    )}
                  </TableCell>
                  <TableCell className={COLUMN.fit}>
                    <Tag
                      tone={
                        REASON_TONES[entry.reason as keyof typeof REASON_TONES] ?? "neutral"
                      }
                    >
                      {entry.reason in REASON_KEYS
                        ? t(REASON_KEYS[entry.reason as keyof typeof REASON_KEYS])
                        : entry.reason.replaceAll("_", " ")}
                    </Tag>
                  </TableCell>
                  <TableCell className={COLUMN.fit}>
                    <Relative value={entry.createdAt} />
                  </TableCell>
                  {mayRemove && (
                    <TableCell className={cn(COLUMN.fit, "text-right")}>
                      {/* Lifting a suppression is reversible — suppress it again —
                          so it acts directly rather than behind a confirmation. */}
                      <RowActions
                        label={t("suppressions.actions", { address: entry.address })}
                        actions={[
                          {
                            label: t("suppressions.remove"),
                            icon: <UndoIcon />,
                            onSelect: () =>
                              submit(
                                { intent: "remove", address: entry.address },
                                { method: "post" },
                              ),
                          },
                        ]}
                      />
                    </TableCell>
                  )}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </ListCard>
    </>
  );
}
