import { Caller, isDomainError, Ulid } from "@mailworker/core";
import { createContainer } from "@web/workers/container";
import { callerForRequest } from "@web/workers/http/session";
import { waiterFor } from "@web/workers/waiter";

export const EVENTS_PATH = "/events";

export async function liveEvents(request: Request, env: Env): Promise<Response> {
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
    return new Response("Expected a WebSocket upgrade.", { status: 426 });
  }

  const origin = request.headers.get("Origin");
  if (origin !== null && origin !== new URL(request.url).origin) {
    return new Response("Cross-origin WebSocket refused.", { status: 403 });
  }

  const container = createContainer(env);
  const caller = await callerForRequest(container, env, request, new Date());
  if (caller === null) return new Response("Not signed in.", { status: 401 });
  if (!Caller.has(caller, "message:read")) {
    return new Response("This credential cannot read messages.", { status: 403 });
  }

  const url = new URL(request.url);
  const inbox = url.searchParams.get("inbox");
  const forwarded = new URL("https://waiter.internal/");
  if (inbox !== null) {
    if (!Caller.has(caller, "inbox:read")) {
      return new Response("This credential cannot read inboxes.", { status: 403 });
    }

    const inboxId = Ulid.tryParse(inbox);
    if (inboxId === null) return new Response("Invalid inbox id.", { status: 400 });

    try {
      await container.services.mailbox.getInbox(caller, inboxId);
    } catch (error) {
      // A caller must not be able to distinguish another identity's inbox from
      // one that does not exist. Both are outside the connection's visibility.
      if (
        isDomainError(error) &&
        (error.code === "forbidden" || error.code === "inbox_not_found")
      ) {
        return new Response("Inbox not found.", { status: 404 });
      }
      throw error;
    }
    forwarded.searchParams.set("inbox", inboxId);
  }

  // This value is derived from the authenticated caller, never from the URL.
  // Admin and legacy unbound credentials retain their account-wide view.
  if (!Caller.has(caller, "admin") && caller.identityId !== null) {
    forwarded.searchParams.set("visibility", "identity");
    forwarded.searchParams.set("identity", caller.identityId);
  } else {
    forwarded.searchParams.set("visibility", "account");
  }

  return await waiterFor(env.WAITER, caller.accountId).fetch(
    new Request(forwarded, { headers: request.headers }),
  );
}
