import { DEFAULT_LOCALE, isLocale, type Locale, negotiate } from "@web/app/i18n";

const COOKIE_NAME = "mw_locale";
const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60;

export function localeFromRequest(request: Request): Locale {
  const stored = readCookie(request.headers.get("Cookie"), COOKIE_NAME);
  if (isLocale(stored)) return stored;
  return negotiate(request.headers.get("Accept-Language"));
}

export function setLocaleCookie(locale: Locale, url: URL): string {
  const secure = url.protocol === "https:" ? "; Secure" : "";
  return `${COOKIE_NAME}=${locale}; Path=/; HttpOnly; SameSite=Lax${secure}; Max-Age=${ONE_YEAR_SECONDS}`;
}

export function localeOrDefault(value: unknown): Locale {
  return isLocale(value) ? value : DEFAULT_LOCALE;
}

/** Same parser as `workers/http/session.ts`, kept local so this module has no dependency on it. */
export function readCookie(header: string | null, name: string): string | null {
  if (header === null) return null;
  for (const pair of header.split(";")) {
    const eq = pair.indexOf("=");
    if (eq === -1) continue;
    if (pair.slice(0, eq).trim() === name) return pair.slice(eq + 1).trim();
  }
  return null;
}
