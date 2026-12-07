import { Ulid } from "@mailworker/core";
import { page } from "@web/app/auth";
import type { Route } from "./+types/delivery-attachment";

export async function loader({ context, request, params }: Route.LoaderArgs) {
  return await page(context, request, async ({ caller, services }) => {
    const { filename, content } = await services.delivery.previewAttachment(
      caller,
      Ulid.parse(params.id),
      Number.parseInt(params.index, 10),
    );
    const safe = filename.replaceAll(/["\\\r\n]/g, "_");

    return new Response(content as BodyInit, {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Length": String(content.byteLength),
        "Content-Disposition": `attachment; filename="${safe}"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, no-store",
      },
    });
  });
}
