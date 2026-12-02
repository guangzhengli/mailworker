import { clearCookie } from "@web/workers/http/session";
import { redirect } from "react-router";
import type { Route } from "./+types/logout";

export async function action({ request }: Route.ActionArgs) {
  return redirect("/login", { headers: { "Set-Cookie": clearCookie(new URL(request.url)) } });
}

export async function loader() {
  throw redirect("/");
}
