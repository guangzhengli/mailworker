import { email } from "@web/workers/email";
import { app } from "@web/workers/http";
import { EVENTS_PATH, liveEvents } from "@web/workers/http/events";
import { IMAGE_PROXY_PATH, imageProxy } from "@web/workers/http/image-proxy";
import { queue } from "@web/workers/queue";
import { renderDashboard } from "@web/workers/render";
import { scheduled } from "@web/workers/scheduled";

export default {
  fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname === "/v1" || url.pathname.startsWith("/v1/")) {
      return app.fetch(request, env, ctx);
    }
    if (url.pathname === EVENTS_PATH) return liveEvents(request, env);
    if (url.pathname === IMAGE_PROXY_PATH) return imageProxy(request, env);
    return renderDashboard(request, env, ctx);
  },
  email,
  queue,
  scheduled,
} satisfies ExportedHandler<Env>;

export { MessageWaiter } from "@web/workers/waiter";
