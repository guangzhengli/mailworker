export const IMAGE_PROXY_PATH = "/img";

const MAX_BYTES = 10 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 10_000;
const BROWSER_CACHE_SECONDS = 7 * 24 * 60 * 60;

async function signingKey(env: Env): Promise<CryptoKey | null> {
  const secret = env.MAILWORKER_SESSION_SECRET ?? env.MAILWORKER_ADMIN_KEY;
  if (secret === undefined || secret.length === 0) return null;
  return await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(`mailworker image proxy\0${secret}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

/**
 * Proxied `src` for each URL, or null when sessions are not configured.
 * Only http and https are proxied; anything else maps to null and is dropped.
 */
export async function imageProxySigner(
  env: Env,
  urls: readonly string[],
): Promise<((url: string) => string | null) | null> {
  const key = await signingKey(env);
  if (key === null) return null;

  const signed = new Map<string, string>();
  for (const url of new Set(urls)) {
    if (!/^https?:\/\//i.test(url)) continue;
    const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(url));
    const query = new URLSearchParams({ u: url, s: base64url(signature) });
    signed.set(url, `${IMAGE_PROXY_PATH}?${query}`);
  }
  return (url) => signed.get(url) ?? null;
}

export async function imageProxy(request: Request, env: Env): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(null, { status: 405 });
  }

  const params = new URL(request.url).searchParams;
  const target = params.get("u");
  const signature = params.get("s");
  const key = await signingKey(env);
  if (key === null || target === null || signature === null) {
    return new Response(null, { status: 404 });
  }

  const bytes = fromBase64url(signature);
  const valid =
    bytes !== null &&
    (await crypto.subtle.verify("HMAC", key, bytes, new TextEncoder().encode(target)));
  if (!valid || !/^https?:\/\//i.test(target)) return new Response(null, { status: 404 });

  let upstream: Response;
  try {
    upstream = await fetch(target, {
      headers: { Accept: "image/avif,image/webp,image/png,image/*;q=0.8" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      cf: { cacheEverything: true, cacheTtl: 24 * 60 * 60 },
    });
  } catch {
    return new Response(null, { status: 502 });
  }

  const type = upstream.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase() ?? "";
  const length = Number(upstream.headers.get("Content-Length") ?? 0);
  // SVG is a document that can run script if opened directly, so it is refused
  // rather than served from this origin.
  if (
    !upstream.ok ||
    !type.startsWith("image/") ||
    type === "image/svg+xml" ||
    length > MAX_BYTES
  ) {
    await upstream.body?.cancel();
    return new Response(null, { status: 502 });
  }

  return new Response(request.method === "HEAD" ? null : upstream.body, {
    headers: {
      "Content-Type": type,
      ...(length > 0 ? { "Content-Length": String(length) } : {}),
      "Cache-Control": `private, max-age=${BROWSER_CACHE_SECONDS}, immutable`,
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}

function base64url(buffer: ArrayBuffer): string {
  let binary = "";
  for (const byte of new Uint8Array(buffer)) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

function fromBase64url(value: string): Uint8Array<ArrayBuffer> | null {
  try {
    const binary = atob(value.replaceAll("-", "+").replaceAll("_", "/"));
    return Uint8Array.from(binary, (char) => char.charCodeAt(0));
  } catch {
    return null;
  }
}
