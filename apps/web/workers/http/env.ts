import type { Caller, Services } from "@mailworker/core";
import type { Container } from "@web/workers/container";

export interface HttpEnv {
  Bindings: Env;
  Variables: {
    container: Container;
    services: Services;
    caller: Caller;
  };
}
