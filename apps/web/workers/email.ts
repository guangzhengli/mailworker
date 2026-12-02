import { MAX_INBOUND_MESSAGE_BYTES } from "@mailworker/core";
import { createContainer } from "@web/workers/container";
import { systemCaller } from "@web/workers/environment";

export async function email(message: ForwardableEmailMessage, env: Env): Promise<void> {
  if (message.rawSize > MAX_INBOUND_MESSAGE_BYTES) {
    message.setReject(`Message exceeds the ${MAX_INBOUND_MESSAGE_BYTES} byte limit.`);
    return;
  }

  const container = createContainer(env);

  const domain = message.to.split("@")[1]?.toLowerCase() ?? null;
  const accountId =
    (domain === undefined || domain === null
      ? null
      : await container.domains.resolveAccount(domain)) ?? container.defaultAccountId;

  const { services } = container;
  const ctx = await systemCaller(container, accountId, "system:email");

  const raw = new Uint8Array(message.rawSize);
  const reader = message.raw.getReader();
  let offset = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.byteLength > raw.byteLength) {
        message.setReject("Raw message size did not match the routing envelope.");
        await reader.cancel("raw size mismatch");
        return;
      }
      raw.set(value, offset);
      offset += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  if (offset !== raw.byteLength) {
    message.setReject("Raw message size did not match the routing envelope.");
    return;
  }

  const result = await services.ingestion.ingest(ctx, {
    recipient: message.to,
    envelopeFrom: message.from,
    raw,
    origin: "email",
  });

  switch (result.outcome) {
    case "stored":
      return;

    case "duplicate":
      return;

    case "unroutable":
      message.setReject(`No inbox accepts mail at ${message.to}.`);
      return;

    case "inbox_unavailable":
      // The address is ours but the inbox is expired or disabled. Same
      // reasoning as above: a bounce is information, a silent drop is not.
      message.setReject(`The inbox at ${message.to} is no longer accepting mail.`);
      return;
  }
}
