import { AccountId, type AccountMode, isDomainError } from "@mailworker/core";
import { can, page } from "@web/app/auth";
import { Button } from "@web/app/components/ui/button";
import { Card, CardContent } from "@web/app/components/ui/card";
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
import { Textarea } from "@web/app/components/ui/textarea";
import { isErrorCode, localeFromMatches, type MessageKey, translator } from "@web/app/i18n";
import { ListCard, PageHeader, Tag } from "@web/app/ui";
import { PlusIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { Form, useNavigation } from "react-router";
import { toast } from "sonner";
import { useTranslations } from "use-intl";
import type { Route } from "./+types/environments";

export const meta: Route.MetaFunction = ({ matches }) => [
  { title: translator(localeFromMatches(matches))("settings.environmentsPageTitle") },
];

/** Admin only: a credential bound to one environment cannot list the others. */
export async function loader({ context, request }: Route.LoaderArgs) {
  return await page(context, request, async ({ caller, services }) => {
    if (!can(caller, "admin")) return { admin: false as const, environments: [] };
    const environments = await services.identity.listEnvironments(caller);
    return {
      admin: true as const,
      environments: environments.map((environment) => ({
        id: environment.id,
        name: environment.name,
        mode: environment.mode,
        testRecipients: [...environment.testRecipients],
      })),
    };
  });
}

export async function action({ context, request }: Route.ActionArgs) {
  return await page(context, request, async ({ caller, services }) => {
    const form = await request.formData();
    const testRecipients = String(form.get("testRecipients") ?? "").split(/[\s,]+/);
    try {
      if (form.get("intent") === "recipients") {
        await services.identity.updateEnvironment(
          caller,
          AccountId.parse(String(form.get("id"))),
          {
            testRecipients,
          },
        );
        return { done: "saved" as const, name: null, error: null };
      }
      const mode = String(form.get("mode") ?? "test") as AccountMode;
      const environment = await services.identity.createEnvironment(caller, {
        env: String(form.get("env") ?? ""),
        mode,
        ...(mode === "test" ? { testRecipients } : {}),
      });
      return { done: "created" as const, name: environment.name, error: null };
    } catch (error) {
      if (isDomainError(error)) {
        return { done: null, name: null, error: { code: error.code, message: error.message } };
      }
      throw error;
    }
  });
}

const MODES: ReadonlyArray<{
  value: AccountMode;
  label: Extract<MessageKey, `settings.mode${string}`>;
  short: Extract<MessageKey, `settings.mode${string}Short`>;
  tone: "success" | "warning";
}> = [
  {
    value: "live",
    label: "settings.modeLive",
    short: "settings.modeLiveShort",
    tone: "success",
  },
  {
    value: "test",
    label: "settings.modeTest",
    short: "settings.modeTestShort",
    tone: "warning",
  },
];

const modeOf = (value: string) => MODES.find((mode) => mode.value === value) ?? MODES[0]!;

export default function Environments({ loaderData, actionData }: Route.ComponentProps) {
  const t = useTranslations();
  const busy = useNavigation().state !== "idle";
  useEffect(() => {
    if (actionData === undefined) return;
    if (actionData.done === "created") {
      toast.success(t("settings.envCreated", { name: actionData.name ?? "" }));
    }
    if (actionData.done === "saved") toast.success(t("settings.testRecipientsSaved"));
    if (actionData.error !== null) {
      toast.error(
        isErrorCode(actionData.error.code)
          ? t(`errors.${actionData.error.code}`)
          : actionData.error.message,
      );
    }
  }, [actionData, t]);

  if (!loaderData.admin) {
    return (
      <>
        <PageHeader title={t("settings.environments")} />
        <Card>
          <CardContent className="text-sm text-secondary-text">
            {t("settings.adminOnly")}
          </CardContent>
        </Card>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={t("settings.environments")}
        description={t("settings.environmentsDescription")}
      >
        <NewEnvironmentDialog busy={busy} />
      </PageHeader>

      <ListCard>
        <ul className="m-0 list-none divide-y divide-border p-0">
          {loaderData.environments.map((environment) => {
            const mode = modeOf(environment.mode);
            return (
              <li key={environment.id} className="flex items-center gap-4 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm font-medium text-title">
                    {environment.name}
                  </div>
                  <p className="m-0 mt-0.5 truncate text-sm text-hint">
                    {environment.mode === "test"
                      ? environment.testRecipients.length === 0
                        ? t("settings.testRecipientsNone")
                        : t("settings.testRecipientsCount", {
                            count: environment.testRecipients.length,
                          })
                      : t(mode.label)}
                  </p>
                </div>
                <Tag tone={mode.tone}>{t(mode.short)}</Tag>
                {environment.mode === "test" && (
                  <TestRecipientsDialog
                    id={environment.id}
                    name={environment.name}
                    recipients={environment.testRecipients}
                    busy={busy}
                  />
                )}
              </li>
            );
          })}
        </ul>
      </ListCard>
    </>
  );
}

function NewEnvironmentDialog({ busy }: { busy: boolean }) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<AccountMode>("test");
  const chosen = MODES.find((one) => one.value === mode);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button size="sm" />}>
        <PlusIcon />
        {t("settings.addEnvironment")}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("settings.addEnvironment")}</DialogTitle>
          <DialogDescription>{t("settings.environmentsDescription")}</DialogDescription>
        </DialogHeader>
        <Form method="post" className="flex flex-col gap-4" onSubmit={() => setOpen(false)}>
          <div className="flex flex-col gap-2">
            <Label htmlFor="env">{t("settings.envNameLabel")}</Label>
            <Input id="env" name="env" required autoFocus placeholder="development" />
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="mode">{t("settings.envModeLabel")}</Label>
            <Select
              name="mode"
              value={mode}
              onValueChange={(value) => setMode(value as AccountMode)}
              items={Object.fromEntries(MODES.map((mode) => [mode.value, t(mode.short)]))}
            >
              <SelectTrigger id="mode" className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MODES.map((mode) => (
                  <SelectItem key={mode.value} value={mode.value}>
                    {t(mode.short)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {chosen !== undefined && <p className="text-xs text-hint">{t(chosen.label)}</p>}
          </div>
          {mode === "test" && <TestRecipientsField defaultValue="" />}
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {t("common.cancel")}
            </DialogClose>
            <Button type="submit" disabled={busy}>
              {t("settings.addEnvironment")}
            </Button>
          </DialogFooter>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

function TestRecipientsField({ defaultValue }: { defaultValue: string }) {
  const t = useTranslations();
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor="testRecipients">{t("settings.testRecipients")}</Label>
      <Textarea
        id="testRecipients"
        name="testRecipients"
        rows={3}
        defaultValue={defaultValue}
        placeholder={"me@example.com\n*@team.example.com"}
        spellCheck={false}
        className="font-mono"
      />
      <p className="text-xs text-hint">{t("settings.testRecipientsHint")}</p>
    </div>
  );
}

function TestRecipientsDialog({
  id,
  name,
  recipients,
  busy,
}: {
  id: string;
  name: string;
  recipients: readonly string[];
  busy: boolean;
}) {
  const t = useTranslations();
  const [open, setOpen] = useState(false);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" size="sm" />}>
        {t("settings.editTestRecipients")}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("settings.editTestRecipients")}</DialogTitle>
          <DialogDescription>{name}</DialogDescription>
        </DialogHeader>
        <Form method="post" className="flex flex-col gap-4" onSubmit={() => setOpen(false)}>
          <input type="hidden" name="intent" value="recipients" />
          <input type="hidden" name="id" value={id} />
          <TestRecipientsField defaultValue={recipients.join("\n")} />
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {t("common.cancel")}
            </DialogClose>
            <Button type="submit" disabled={busy}>
              {t("settings.save")}
            </Button>
          </DialogFooter>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
