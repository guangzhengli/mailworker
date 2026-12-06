import type { Locale } from "@web/app/i18n";

/** The BCP 47 tag to format with. `en-GB` because the day-month order was the existing choice. */
const TAGS: Readonly<Record<Locale, string>> = { en: "en-GB", zh: "zh-CN" };

const absolute = new Map<Locale, Intl.DateTimeFormat>();
const relative = new Map<Locale, Intl.RelativeTimeFormat>();

function absoluteFor(locale: Locale): Intl.DateTimeFormat {
  const hit = absolute.get(locale);
  if (hit !== undefined) return hit;
  const made = new Intl.DateTimeFormat(TAGS[locale], {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZone: "UTC",
  });
  absolute.set(locale, made);
  return made;
}

function relativeFor(locale: Locale): Intl.RelativeTimeFormat {
  const hit = relative.get(locale);
  if (hit !== undefined) return hit;
  const made = new Intl.RelativeTimeFormat(TAGS[locale], {
    style: "narrow",
    numeric: "always",
  });
  relative.set(locale, made);
  return made;
}

const clock = new Map<Locale, Intl.DateTimeFormat>();

export function formatClock(locale: Locale, date: Date): string {
  let made = clock.get(locale);
  if (made === undefined) {
    made = new Intl.DateTimeFormat(TAGS[locale], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      timeZone: "UTC",
    });
    clock.set(locale, made);
  }
  return made.format(date);
}

export function formatAbsolute(locale: Locale, date: Date): string {
  return absoluteFor(locale).format(date);
}

const UNITS: ReadonlyArray<{
  readonly limit: number;
  readonly per: number;
  readonly unit: Intl.RelativeTimeFormatUnit;
}> = [
  { limit: 60, per: 1, unit: "second" },
  { limit: 3600, per: 60, unit: "minute" },
  { limit: 86400, per: 3600, unit: "hour" },
  { limit: Number.POSITIVE_INFINITY, per: 86400, unit: "day" },
];

export function formatRelative(locale: Locale, date: Date, now: Date = new Date()): string {
  const seconds = Math.round((date.getTime() - now.getTime()) / 1000);
  const magnitude = Math.abs(seconds);
  const chosen = UNITS.find(({ limit }) => magnitude < limit) ?? UNITS[UNITS.length - 1];
  if (chosen === undefined) return "";
  // Rounded before it is signed, so that -90s and +90s both read as 2 of a unit.
  const value = Math.round(magnitude / chosen.per) * Math.sign(seconds);
  return relativeFor(locale).format(value, chosen.unit);
}
