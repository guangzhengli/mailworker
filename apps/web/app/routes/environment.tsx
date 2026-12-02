import { AccountId } from "@mailworker/core";
import { page } from "@web/app/auth";
import { setEnvironmentCookie } from "@web/workers/http/session";
import { redirect } from "react-router";
import type { Route } from "./+types/environment";

export async function action({ context, request }: Route.ActionArgs) {
  return await page(context, request, async () => {
    const form = await request.formData();
    const accountId = AccountId.parse(String(form.get("accountId") ?? "").trim());

    // Home rather than back: the page you were on names a row id that belongs to
    // the environment you just left, and a 404 is a poor welcome.
    throw redirect("/", {
      headers: { "Set-Cookie": setEnvironmentCookie(accountId, new URL(request.url)) },
    });
  });
}

export async function loader() {
  throw redirect("/");
}
