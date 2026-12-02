import type { Container } from "@web/workers/container";
import { createContext } from "react-router";

export interface WorkerContext {
  readonly env: Env;
  readonly ctx: ExecutionContext;
  readonly container: Container;
}

export const workerContext = createContext<WorkerContext>();
