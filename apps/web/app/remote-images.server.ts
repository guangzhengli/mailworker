import { readCookie } from "@web/app/i18n/locale.server";

export type RemoteImages = "auto" | "ask";

const COOKIE_NAME = "mw_images";
const ONE_YEAR_SECONDS = 365 * 24 * 60 * 60;

export function remoteImagesFromRequest(request: Request): RemoteImages {
  return readCookie(request.headers.get("Cookie"), COOKIE_NAME) === "ask" ? "ask" : "auto";
}

export function isRemoteImages(value: unknown): value is RemoteImages {
  return value === "auto" || value === "ask";
}

export function setRemoteImagesCookie(value: RemoteImages, url: URL): string {
  const secure = url.protocol === "https:" ? "; Secure" : "";
  return `${COOKIE_NAME}=${value}; Path=/; HttpOnly; SameSite=Lax${secure}; Max-Age=${ONE_YEAR_SECONDS}`;
}
