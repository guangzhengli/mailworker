import { isLocale } from "@web/app/i18n";
import { setLocaleCookie } from "@web/app/i18n/locale.server";
import { redirect } from "react-router";
import type { Route } from "./+types/locale";

export async function action({ request }: Route.ActionArgs) {
  const form = await request.formData();
  const locale = form.get("locale");

  if (!isLocale(locale)) {
    // An unknown locale is a bad request, not a reason to reset the preference to
    // English — the reader who is on Chinese would lose it to a typo'd form.
    return redirect(safeReturn(request));
  }

  return redirect(safeReturn(request), {
    headers: { "Set-Cookie": setLocaleCookie(locale, new URL(request.url)) },
  });
}

export async function loader() {
  throw redirect("/");
}

function safeReturn(request: Request): string {
  const raw = new URL(request.url).searchParams.get("return");
  if (raw === null) return "/";
  try {
    const target = new URL(raw, request.url);
    if (target.origin !== new URL(request.url).origin) return "/";
    return `${target.pathname}${target.search}`;
  } catch {
    return "/";
  }
}
