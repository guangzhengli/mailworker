import { httpStatusFor } from "@mailworker/contract";
import type { Caller, Scope, Services } from "@mailworker/core";
import { Caller as CallerRules, isDomainError } from "@mailworker/core";
import { workerContext } from "@web/app/context";
import type { Container } from "@web/workers/container";
import { callerForRequest } from "@web/workers/http/session";
import { type RouterContextProvider, redirect } from "react-router";

export interface Authenticated {
  readonly caller: Caller;
  readonly services: Services;
  readonly container: Container;
  readonly env: Env;
}

export async function page<T>(
  context: Readonly<RouterContextProvider>,
  request: Request,
  body: (auth: Authenticated) => Promise<T>,
): Promise<T> {
  const { env, container } = context.get(workerContext);
  const caller = await callerForRequest(container, env, request, new Date());

  if (caller === null) throw redirect(loginFor(request));

  try {
    return await body({ caller, services: container.services, container, env });
  } catch (error) {
    if (error instanceof Response) throw error;

    if (isDomainError(error)) {
      throw new Response(error.message, {
        status: httpStatusFor(error.code),
        statusText: error.code,
      });
    }

    throw error;
  }
}

function loginFor(request: Request): string {
  const url = new URL(request.url);
  const next = `${url.pathname}${url.search}`;
  return next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`;
}

export function can(caller: Caller, scope: Scope): boolean {
  return CallerRules.has(caller, scope);
}
