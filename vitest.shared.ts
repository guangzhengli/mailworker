import { fileURLToPath } from "node:url";

export const packageAliases: Record<string, string> = {
  "@cli": fileURLToPath(new URL("./packages/cli/src", import.meta.url)),
  "@core": fileURLToPath(new URL("./packages/core/src", import.meta.url)),
  "@mime": fileURLToPath(new URL("./packages/mime/src", import.meta.url)),
  "@contract": fileURLToPath(new URL("./packages/contract/src", import.meta.url)),
  "@web": fileURLToPath(new URL("./apps/web", import.meta.url)),
};
