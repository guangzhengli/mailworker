import { can, page } from "@web/app/auth";
import { capabilitiesOf, landingPage } from "@web/app/capabilities";
import { redirect } from "react-router";
import type { Route } from "./+types/home";

export async function loader({ context, request }: Route.LoaderArgs) {
  return await page(context, request, async ({ caller, container }) => {
    if (!can(caller, "admin")) throw redirect(landingPage(capabilitiesOf(caller)));
    const now = new Date();
    const [readiness, summary] = await Promise.all([
      container.dashboard.readiness(caller, now),
      container.dashboard.summary(caller, now, now),
    ]);
    const unused = summary.totalDeliveries === 0 && summary.totalMessages === 0;
    const incomplete =
      readiness.domains === 0 ||
      readiness.activeInboxes === 0 ||
      readiness.agents === 0 ||
      readiness.activeKeys === 0;
    throw redirect(unused && incomplete ? "/settings/health" : "/mail");
  });
}
