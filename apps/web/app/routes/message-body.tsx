import { Ulid } from "@mailworker/core";
import { sanitizeHtml } from "@mailworker/mime";
import { page } from "@web/app/auth";
import { bodyFrameResponse } from "@web/app/body-frame.server";
import { localeFromRequest } from "@web/app/i18n/locale.server";
import type { Route } from "./+types/message-body";

export async function loader({ context, request, params }: Route.LoaderArgs) {
  return await page(context, request, async ({ caller, services }) => {
    const message = await services.mailbox.getMessage(caller, Ulid.parse(params.id));

    const url = new URL(request.url);
    const allowRemoteImages = url.searchParams.get("images") === "1";
    const { html, blockedRemoteImages } = sanitizeHtml(message.bodyHtml ?? "", {
      allowRemoteImages,
    });

    return bodyFrameResponse({
      locale: localeFromRequest(request),
      html,
      parentOrigin: url.origin,
      allowRemoteImages,
      blockedRemoteImages,
    });
  });
}
