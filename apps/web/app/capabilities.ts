import type { Caller } from "@mailworker/core";
import { Caller as CallerRules } from "@mailworker/core";

export interface Capabilities {
  readonly admin: boolean;
  readonly readsMail: boolean;
  readonly readsInboxes: boolean;
  readonly writesInboxes: boolean;
  readonly mayApprove: boolean;
}

export function capabilitiesOf(caller: Caller): Capabilities {
  const has = (scope: Parameters<typeof CallerRules.has>[1]) => CallerRules.has(caller, scope);
  return {
    admin: has("admin"),
    readsMail: has("message:read"),
    readsInboxes: has("inbox:read"),
    writesInboxes: has("inbox:write"),
    mayApprove:
      caller.identityId === null &&
      (has("admin") || (has("message:approve") && has("message:read"))),
  };
}

/** Every page the navigation links to, and who it is shown to. */
export const PAGES = {
  "/mail": (c: Capabilities) => c.readsMail,
  "/approvals": (c: Capabilities) => c.mayApprove,
  "/deliveries": (c: Capabilities) => c.readsMail,
  "/settings": () => true,
  "/settings/addresses": (c: Capabilities) => c.readsInboxes,
  "/settings/agents": (c: Capabilities) => c.admin,
  "/settings/environments": (c: Capabilities) => c.admin,
  "/settings/suppressions": (c: Capabilities) => c.admin,
  "/settings/health": () => true,
} as const satisfies Record<string, (c: Capabilities) => boolean>;

export type PagePath = keyof typeof PAGES;

export function canOpen(c: Capabilities, path: PagePath): boolean {
  return PAGES[path](c);
}

/** Where a key lands after signing in: the first page it may open. */
export function landingPage(c: Capabilities): PagePath {
  const order: readonly PagePath[] = ["/mail", "/approvals", "/deliveries", "/settings"];
  return order.find((path) => canOpen(c, path)) ?? "/settings";
}
