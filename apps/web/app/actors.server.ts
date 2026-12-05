import type { Caller } from "@mailworker/core";
import type { Container } from "@web/workers/container";

export type Actor =
  | { readonly kind: "admin" }
  | { readonly kind: "key"; readonly name: string; readonly agent: string | null }
  | { readonly kind: "system" }
  | { readonly kind: "unknown"; readonly raw: string };

/** Agent names by id; anyone who can see a send may see which agent made it. */
export async function agentNames(
  container: Container,
  caller: Caller,
): Promise<Map<string, string>> {
  const identities = await container.identities.list(caller);
  return new Map(identities.map((identity) => [identity.id, identity.name]));
}

/** Turns an audit subject such as `key:mw_live_8fa2c1` into something a person recognises. */
export async function describeActor(
  container: Container,
  caller: Caller,
  subject: string,
): Promise<Actor> {
  if (subject === "key:bootstrap") return { kind: "admin" };
  if (subject.startsWith("system:")) return { kind: "system" };
  if (subject.startsWith("key:")) {
    const key = await container.apiKeys.findByPrefix(subject.slice(4)).catch(() => null);
    if (key !== null) {
      const identity =
        key.identityId === null
          ? null
          : await container.identities.findById(caller, key.identityId).catch(() => null);
      return { kind: "key", name: key.name, agent: identity?.name ?? null };
    }
  }
  return { kind: "unknown", raw: subject };
}
