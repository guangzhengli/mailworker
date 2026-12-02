import type { AccountId, Caller } from "@mailworker/core";
import type { Container } from "@web/workers/container";
import { callerForToken } from "@web/workers/http/auth";

const COOKIE_NAME = "mw_session";
const ENV_COOKIE_NAME = "mw_env";
const DEFAULT_TTL_MS = 12 * 60 * 60 * 1000;

interface SealedSession {
  readonly token: string;
  /** Epoch milliseconds. Checked server-side; `Max-Age` only tidies up. */
  readonly exp: number;
}

async function sessionKey(env: Env): Promise<CryptoKey | null> {
  const secret = env.MAILWORKER_SESSION_SECRET ?? env.MAILWORKER_ADMIN_KEY;
  if (secret === undefined || secret.length === 0) return null;

  const material = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(secret));
  return await crypto.subtle.importKey("raw", material, "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
}

export async function sessionsAvailable(env: Env): Promise<boolean> {
  return (await sessionKey(env)) !== null;
}

export async function seal(
  env: Env,
  token: string,
  now: Date,
  ttlMs: number = DEFAULT_TTL_MS,
): Promise<string | null> {
  const key = await sessionKey(env);
  if (key === null) return null;

  const payload: SealedSession = { token, exp: now.getTime() + ttlMs };
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const sealed = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(JSON.stringify(payload)),
  );

  const bytes = new Uint8Array(iv.length + sealed.byteLength);
  bytes.set(iv, 0);
  bytes.set(new Uint8Array(sealed), iv.length);
  return base64UrlEncode(bytes);
}

export async function open(env: Env, cookieValue: string, now: Date): Promise<string | null> {
  const key = await sessionKey(env);
  if (key === null) return null;

  try {
    const bytes = base64UrlDecode(cookieValue);
    if (bytes.length <= 12) return null;

    const plaintext = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: bytes.subarray(0, 12) },
      key,
      bytes.subarray(12),
    );
    const payload = JSON.parse(new TextDecoder().decode(plaintext)) as SealedSession;

    if (typeof payload.token !== "string" || typeof payload.exp !== "number") return null;
    if (payload.exp <= now.getTime()) return null;
    return payload.token;
  } catch {
    return null;
  }
}

export async function callerForRequest(
  container: Container,
  env: Env,
  request: Request,
  now: Date,
): Promise<Caller | null> {
  const cookies = request.headers.get("Cookie");
  const value = readCookie(cookies, COOKIE_NAME);
  if (value === null) return null;

  const token = await open(env, value, now);
  if (token === null) return null;

  const target = readCookie(cookies, ENV_COOKIE_NAME);

  try {
    return await callerForToken(
      container,
      env,
      token,
      now,
      target === null ? undefined : (target as AccountId),
    );
  } catch {
    if (target === null) return null;
    try {
      return await callerForToken(container, env, token, now);
    } catch {
      return null;
    }
  }
}

export function setEnvironmentCookie(accountId: AccountId, url: URL): string {
  const secure = url.protocol === "https:" ? "; Secure" : "";
  return `${ENV_COOKIE_NAME}=${accountId}; Path=/; HttpOnly; SameSite=Lax${secure}; Max-Age=${Math.floor(DEFAULT_TTL_MS / 1000)}`;
}

export function clearEnvironmentCookie(url: URL): string {
  const secure = url.protocol === "https:" ? "; Secure" : "";
  return `${ENV_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax${secure}; Max-Age=0`;
}

export function setCookie(value: string, url: URL, ttlMs: number = DEFAULT_TTL_MS): string {
  const secure = url.protocol === "https:" ? "; Secure" : "";
  return `${COOKIE_NAME}=${value}; Path=/; HttpOnly; SameSite=Lax${secure}; Max-Age=${Math.floor(ttlMs / 1000)}`;
}

export function clearCookie(url: URL): string {
  const secure = url.protocol === "https:" ? "; Secure" : "";
  return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax${secure}; Max-Age=0`;
}

function readCookie(header: string | null, name: string): string | null {
  if (header === null) return null;
  for (const pair of header.split(";")) {
    const eq = pair.indexOf("=");
    if (eq === -1) continue;
    if (pair.slice(0, eq).trim() === name) return pair.slice(eq + 1).trim();
  }
  return null;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function base64UrlDecode(value: string): Uint8Array<ArrayBuffer> {
  const padded = value.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(padded);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
