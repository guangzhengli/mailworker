import { Ulid } from "@mailworker/core";
import { sanitizeHtml } from "@mailworker/mime";
import { page } from "@web/app/auth";
import { bodyFrameResponse } from "@web/app/body-frame.server";
import { localeFromRequest } from "@web/app/i18n/locale.server";
import { remoteImagesFromRequest } from "@web/app/remote-images.server";
import { imageProxySigner } from "@web/workers/http/image-proxy";
import type { Route } from "./+types/message-body";

export async function loader({ context, request, params }: Route.LoaderArgs) {
  return await page(context, request, async ({ caller, services, env }) => {
    const message = await services.mailbox.getMessage(caller, Ulid.parse(params.id));

    const url = new URL(request.url);
    const requested = url.searchParams.get("images");
    const wanted =
      requested === "1" ||
      (requested !== "0" &&
        remoteImagesFromRequest(request) === "auto" &&
        !(await services.mailbox.getInbox(caller, message.inboxId).then(
          (inbox) => inbox.muted,
          () => true,
        )));

    const bodyHtml = message.bodyHtml ?? "";
    const signer = wanted
      ? await imageProxySigner(env, sanitizeHtml(bodyHtml).remoteImages)
      : null;
    const allowRemoteImages = signer !== null;
    const { html, blockedRemoteImages } = sanitizeHtml(bodyHtml, {
      allowRemoteImages,
      ...(signer !== null ? { remoteImageSrc: signer } : {}),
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
