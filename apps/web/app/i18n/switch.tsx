import { LOCALES, type Locale } from "@web/app/i18n";
import { useLocation } from "react-router";
import { useLocale } from "use-intl";

export const LOCALE_NAMES: Readonly<
  Record<Locale, { readonly long: string; readonly short: string }>
> = {
  en: { long: "English", short: "EN" },
  zh: { long: "中文", short: "中" },
};

export function useLocaleSwitch(): {
  readonly locale: Locale;
  readonly next: Locale;
  readonly action: string;
} {
  const locale = useLocale();
  const location = useLocation();

  const next = (LOCALES.find((candidate) => candidate !== locale) ?? locale) as Locale;
  const returnTo = `${location.pathname}${location.search}`;

  return { locale, next, action: `/locale?return=${encodeURIComponent(returnTo)}` };
}
