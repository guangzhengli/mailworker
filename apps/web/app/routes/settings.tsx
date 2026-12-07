import { describeActor } from "@web/app/actors.server";
import { page } from "@web/app/auth";
import { Button } from "@web/app/components/ui/button";
import { Card } from "@web/app/components/ui/card";
import { LOCALES, localeFromMatches, type MessageKey, translator } from "@web/app/i18n";
import { LOCALE_NAMES, useLocaleSwitch } from "@web/app/i18n/switch";
import { cn } from "@web/app/lib/utils";
import {
  isRemoteImages,
  type RemoteImages,
  remoteImagesFromRequest,
  setRemoteImagesCookie,
} from "@web/app/remote-images.server";
import { type Theme, useTheme } from "@web/app/theme";
import { Mono, PageHeader, ScopeLabel, SectionTitle, Tag, useActorLabel } from "@web/app/ui";
import { MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import { Form, redirect } from "react-router";
import { useTranslations } from "use-intl";
import type { Route } from "./+types/settings";

export const meta: Route.MetaFunction = ({ matches }) => [
  { title: translator(localeFromMatches(matches))("settings.pageTitle") },
];

export async function loader({ context, request }: Route.LoaderArgs) {
  return await page(context, request, async ({ caller, container }) => {
    return {
      actor: await describeActor(container, caller, caller.subject),
      remoteImages: remoteImagesFromRequest(request),
      scopes: caller.scopes,
      accountId: caller.accountId,
    };
  });
}

export async function action({ context, request }: Route.ActionArgs) {
  return await page(context, request, async () => {
    const form = await request.formData();
    const remoteImages = form.get("remoteImages");
    if (!isRemoteImages(remoteImages)) return null;
    throw redirect("/settings", {
      headers: { "Set-Cookie": setRemoteImagesCookie(remoteImages, new URL(request.url)) },
    });
  });
}

function Group({ children }: { children: React.ReactNode }) {
  return <Card className="gap-0 divide-y divide-border/70 py-0">{children}</Card>;
}

function Row({
  label,
  description,
  children,
}: {
  label: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-5 py-4">
      <div className="min-w-0">
        <div className="text-sm font-medium text-title">{label}</div>
        {description !== undefined && (
          <p className="mt-0.5 max-w-prose text-sm leading-relaxed text-hint">{description}</p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  );
}

function Segmented({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <fieldset
      aria-label={label}
      className="inline-flex items-center gap-0.5 rounded-control bg-muted p-0.5"
    >
      {children}
    </fieldset>
  );
}

function Segment({
  active,
  className,
  children,
  ...props
}: React.ComponentProps<typeof Button> & { active: boolean }) {
  return (
    <Button
      variant="ghost"
      size="sm"
      aria-pressed={active}
      className={cn(
        "h-7 gap-1.5 rounded-sm px-3 text-sm",
        active
          ? "bg-card text-title shadow-xs border border-border hover:bg-card dark:bg-popover"
          : "text-secondary-text hover:bg-transparent hover:text-title",
        className,
      )}
      {...props}
    >
      {children}
    </Button>
  );
}

type ThemeKey = Extract<MessageKey, `settings.theme${string}`>;

const THEMES: ReadonlyArray<{
  value: Theme;
  label: ThemeKey;
  Icon: typeof SunIcon;
}> = [
  { value: "light", label: "settings.themeLight", Icon: SunIcon },
  { value: "dark", label: "settings.themeDark", Icon: MoonIcon },
  { value: "system", label: "settings.themeSystem", Icon: MonitorIcon },
];

function ThemeChoice() {
  const { theme, setTheme } = useTheme();
  const t = useTranslations();

  return (
    <Segmented label={t("settings.theme")}>
      {THEMES.map(({ value, label, Icon }) => (
        <Segment
          key={value}
          active={theme === value}
          onClick={() => setTheme(value)}
          type="button"
        >
          <Icon className="size-3.5" />
          {t(label)}
        </Segment>
      ))}
    </Segmented>
  );
}

function LanguageChoice() {
  const { locale, action } = useLocaleSwitch();
  const t = useTranslations();

  return (
    <Form method="post" action={action}>
      <Segmented label={t("settings.language")}>
        {LOCALES.map((candidate) => (
          <Segment
            key={candidate}
            active={candidate === locale}
            type="submit"
            name="locale"
            value={candidate}
          >
            {LOCALE_NAMES[candidate].long}
          </Segment>
        ))}
      </Segmented>
    </Form>
  );
}

const REMOTE_IMAGES: ReadonlyArray<{
  value: RemoteImages;
  label: Extract<MessageKey, `settings.remoteImages${string}`>;
}> = [
  { value: "auto", label: "settings.remoteImagesAuto" },
  { value: "ask", label: "settings.remoteImagesAsk" },
];

function RemoteImagesChoice({ value }: { value: RemoteImages }) {
  const t = useTranslations();

  return (
    <Form method="post">
      <Segmented label={t("settings.remoteImages")}>
        {REMOTE_IMAGES.map((option) => (
          <Segment
            key={option.value}
            active={option.value === value}
            type="submit"
            name="remoteImages"
            value={option.value}
          >
            {t(option.label)}
          </Segment>
        ))}
      </Segmented>
    </Form>
  );
}

export default function Settings({ loaderData }: Route.ComponentProps) {
  const t = useTranslations();
  const actorLabel = useActorLabel();
  const { actor } = loaderData;
  const actorHint =
    actor.kind === "admin"
      ? t("actor.adminHint")
      : actor.kind === "key"
        ? actor.agent === null
          ? t("actor.keyHint", { name: actor.name })
          : t("actor.keyHintAgent", { name: actor.name, agent: actor.agent })
        : undefined;

  return (
    <>
      <PageHeader title={t("settings.title")} />

      <SectionTitle>{t("settings.general")}</SectionTitle>
      <Group>
        <Row label={t("settings.theme")} description={t("settings.themeDescription")}>
          <ThemeChoice />
        </Row>
        <Row label={t("settings.language")} description={t("settings.languageDescription")}>
          <LanguageChoice />
        </Row>
        <Row
          label={t("settings.remoteImages")}
          description={t("settings.remoteImagesDescription")}
        >
          <RemoteImagesChoice value={loaderData.remoteImages} />
        </Row>
      </Group>

      <SectionTitle>{t("settings.account")}</SectionTitle>
      <Group>
        <Row
          label={t("settings.signedInAs")}
          {...(actorHint === undefined ? {} : { description: actorHint })}
        >
          <span className="text-title">{actorLabel(loaderData.actor)}</span>
        </Row>
        <Row label={t("field.scopes")} description={t("settings.scopesNote")}>
          {loaderData.scopes.length === 0 ? (
            <span className="text-hint">{t("common.dash")}</span>
          ) : (
            <span className="flex flex-wrap justify-end gap-1.5">
              {loaderData.scopes.map((scope) => (
                <Tag key={scope}>
                  <ScopeLabel scope={scope} />
                </Tag>
              ))}
            </span>
          )}
        </Row>
        <Row label={t("settings.accountId")}>
          <Mono className="text-title">{loaderData.accountId}</Mono>
        </Row>
      </Group>
    </>
  );
}
