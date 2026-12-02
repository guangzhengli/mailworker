import type { WebhookRequest, WebhookSender } from "@mailworker/core";
import { WebhookSignature } from "@mailworker/core";

/** Give up on one attempt rather than holding a queue slot on a dead host. */
const TIMEOUT_MS = 10_000;

export class SigningWebhookSender implements WebhookSender {
  async deliver(request: WebhookRequest): Promise<void> {
    const timestamp = Math.floor(request.timestamp.getTime() / 1000);
    const signature = await sign(
      request.secret,
      WebhookSignature.signingInput(request.messageId, timestamp, request.body),
    );

    const response = await fetch(request.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "webhook-id": request.messageId,
        "webhook-timestamp": String(timestamp),
        "webhook-signature": WebhookSignature.header(signature),
        "User-Agent": "Mailworker/1.0",
      },
      body: request.body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(`${request.url} answered ${response.status}`);
    }
  }
}

async function sign(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret.replace(/^whsec_/, "")),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return btoa(String.fromCharCode(...new Uint8Array(mac)));
}
