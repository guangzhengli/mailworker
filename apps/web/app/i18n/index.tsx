import { ERROR_CODES, type ErrorCode } from "@mailworker/contract";
import { type Catalog, en } from "@web/app/i18n/locales/en";
import { zh } from "@web/app/i18n/locales/zh";
import {
  createTranslator,
  IntlProvider,
  type MessageKeys,
  type NestedKeyOf,
  type _Translator as Translator,
} from "use-intl";

export const LOCALES = ["en", "zh"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";

const CATALOGS: Readonly<Record<Locale, Catalog>> = { en, zh };

declare module "use-intl" {
  interface AppConfig {
    Locale: Locale;
    Messages: typeof en;
  }
}

/** Every leaf message, as a dotted path — `"settings.themeLight"`. */
export type MessageKey = MessageKeys<typeof en, NestedKeyOf<typeof en>>;

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (LOCALES as readonly string[]).includes(value);
}

const translators = new Map<Locale, Translator<typeof en>>();

/** `t` for code that cannot call a hook: `meta` functions, actions, server-rendered HTML. */
export function translator(locale: Locale): Translator<typeof en> {
  const hit = translators.get(locale);
  if (hit !== undefined) return hit;
  // Typed as English so call sites get the same argument checking as `useTranslations`;
  // `satisfies Catalog` in zh.ts guarantees the shape matches.
  const made = createTranslator({ locale, messages: CATALOGS[locale] as typeof en });
  translators.set(locale, made);
  return made;
}

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === "string" && (ERROR_CODES as readonly string[]).includes(value);
}

export function negotiate(acceptLanguage: string | null): Locale {
  if (acceptLanguage === null) return DEFAULT_LOCALE;

  const ranked = acceptLanguage
    .split(",")
    .map((part) => {
      const [tag, ...params] = part.trim().split(";");
      const q = params.find((p) => p.trim().startsWith("q="));
      const quality = q === undefined ? 1 : Number.parseFloat(q.trim().slice(2));
      return {
        tag: (tag ?? "").trim().toLowerCase(),
        q: Number.isFinite(quality) ? quality : 0,
      };
    })
    .filter((entry) => entry.tag.length > 0 && entry.q > 0)
    .sort((a, b) => b.q - a.q);

  for (const { tag } of ranked) {
    if (tag === "*") return DEFAULT_LOCALE;
    const primary = tag.split("-")[0];
    const hit = LOCALES.find((locale) => locale === primary);
    if (hit !== undefined) return hit;
  }
  return DEFAULT_LOCALE;
}

export function localeFromMatches(
  matches: ReadonlyArray<{ readonly id: string; readonly loaderData: unknown } | undefined>,
): Locale {
  const rootData = matches.find((match) => match?.id === "root")?.loaderData;
  if (typeof rootData === "object" && rootData !== null && "locale" in rootData) {
    const locale = (rootData as { locale: unknown }).locale;
    if (isLocale(locale)) return locale;
  }
  return DEFAULT_LOCALE;
}

export function LocaleProvider({
  locale,
  children,
}: {
  locale: Locale;
  children: React.ReactNode;
}) {
  return (
    <IntlProvider locale={locale} messages={CATALOGS[locale] as typeof en} timeZone="UTC">
      {children}
    </IntlProvider>
  );
}
