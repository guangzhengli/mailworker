import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-pool-workers";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";
import { packageAliases } from "../../vitest.shared";

function stubServerBuild(): Plugin {
  const id = "virtual:react-router/server-build";
  return {
    name: "mailworker:stub-server-build",
    resolveId: (source) => (source === id ? `\0${id}` : null),
    load: (resolved) =>
      resolved === `\0${id}`
        ? `export const routes = {};
           export const entry = {
             module: {
               default() {
                 throw new Error(
                   "The dashboard is not built in the workerd suite. Test route loaders " +
                     "directly, or add a Vitest project that runs the React Router plugin."
                 );
               },
             },
           };
           export const assets = { entry: { module: "", imports: [] }, routes: {}, url: "", version: "test" };
           export const publicPath = "/";
           export const assetsBuildDirectory = "build/client";
           export const future = {};
           export const isSpaMode = false;
           export const ssr = true;
           export const basename = "/";`
        : null,
  };
}

const migrations = await readD1Migrations("./migrations");

export default defineConfig({
  plugins: [
    stubServerBuild(),
    cloudflareTest({
      main: "./workers/entry.ts",
      miniflare: {
        compatibilityDate: "2026-07-01",
        compatibilityFlags: ["nodejs_compat"],
        d1Databases: ["DB"],
        r2Buckets: ["BLOBS"],
        durableObjects: { WAITER: "MessageWaiter" },
        queueProducers: { DISPATCH_QUEUE: "mailworker-dispatch" },
        bindings: {
          // Handed to the setup file, which applies them once per suite.
          TEST_MIGRATIONS: migrations,
          MAILWORKER_ACCOUNT_ID: "default",
          MAILWORKER_ADMIN_KEY: "test-bootstrap-key",
        },
      },
    }),
  ],
  resolve: { alias: packageAliases },
  test: {
    include: ["test/**/*.test.ts"],
    setupFiles: ["./test/setup.ts"],
  },
});
