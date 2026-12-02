import { Ulid } from "@mailworker/core";
import { page } from "@web/app/auth";
import type { Route } from "./+types/attachment";

export async function loader({ context, request, params }: Route.LoaderArgs) {
  return await page(context, request, async ({ caller, services }) => {
    const { meta, content } = await services.mailbox.getAttachment(
      caller,
      Ulid.parse(params.id),
      Ulid.parse(params.attachmentId),
    );

    const filename = (meta.filename ?? "attachment").replaceAll(/["\\\r\n]/g, "_");

    return new Response(content as BodyInit, {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(meta.size),
        "Content-Disposition": `attachment; filename="${filename}"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  });
}
