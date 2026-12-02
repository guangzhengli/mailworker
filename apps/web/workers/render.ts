import * as build from "virtual:react-router/server-build";
import { workerContext } from "@web/app/context";
import { createContainer } from "@web/workers/container";
import { createRequestHandler, RouterContextProvider, type ServerBuild } from "react-router";

const handler = createRequestHandler(
  build as unknown as ServerBuild,
  import.meta.env?.MODE ?? "production",
);

export function renderDashboard(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Promise<Response> {
  const context = new RouterContextProvider();
  context.set(workerContext, { env, ctx, container: createContainer(env) });
  return handler(request, context);
}
