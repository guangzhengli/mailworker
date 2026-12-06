import { redirect } from "react-router";
import type { Route } from "./+types/moved";

const MOVES: ReadonlyArray<readonly [RegExp, (match: RegExpMatchArray) => string]> = [
  [/^\/sent\/?$/, () => "/deliveries"],
  [/^\/sent\/([^/]+)\/body\/?$/, (m) => `/deliveries/${m[1]}/body`],
  [/^\/sent\/([^/]+)\/?$/, (m) => `/deliveries/${m[1]}`],
  [/^\/inboxes\/?$/, () => "/settings/addresses"],
  [/^\/agents\/?$/, () => "/settings/agents"],
  [/^\/status\/?$/, () => "/settings/health"],
  [/^\/settings\/diagnostics\/?$/, () => "/settings/health"],
];

export function loader({ request }: Route.LoaderArgs) {
  const url = new URL(request.url);
  for (const [pattern, target] of MOVES) {
    const match = url.pathname.match(pattern);
    if (match !== null) return redirect(`${target(match)}${url.search}`, 308);
  }
  return redirect("/", 308);
}
