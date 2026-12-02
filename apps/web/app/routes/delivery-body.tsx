import { Ulid } from "@mailworker/core";
import { sanitizeHtml } from "@mailworker/mime";
import { page } from "@web/app/auth";
import { bodyFrameResponse } from "@web/app/body-frame.server";
import { localeFromRequest } from "@web/app/i18n/locale.server";
import type { Route } from "./+types/delivery-body";

export async function loader({ context, request, params }: Route.LoaderArgs) {
  return await page(context, request, async ({ caller, services }) => {
    const preview = await services.delivery.preview(caller, Ulid.parse(params.id));
    const { html } = sanitizeHtml(preview.html ?? "", { allowRemoteImages: false });

    return bodyFrameResponse({
      locale: localeFromRequest(request),
      html,
      parentOrigin: new URL(request.url).origin,
      allowRemoteImages: false,
      blockedRemoteImages: 0,
    });
  });
}
