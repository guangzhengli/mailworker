import type { Client } from "@cli/client";
import { emit, type OutputOptions } from "@cli/output";
import type { EnvironmentDto } from "@mailworker/contract";
import { Command } from "commander";

export function envCommand(client: () => Client): Command {
  const env = new Command("env").description("List and create environments");

  env
    .command("create")
    .description("Add an environment to this project.")
    .requiredOption("--name <name>", "e.g. development, staging")
    .option("--mode <mode>", "live | test — a test environment sends nothing out", "test")
    .option("--domain <host>", "the hostname it receives on, e.g. dev.mail.example.com")
    .option(
      "--test-recipient <pattern...>",
      "test only: an address or *@domain that really receives mail",
    )
    .option("--json")
    .action(
      async (
        options: OutputOptions & {
          name: string;
          mode: string;
          domain?: string;
          testRecipient?: string[];
        },
      ) => {
        const created = await client().post<EnvironmentDto>("/v1/environments", {
          env: options.name,
          mode: options.mode,
          ...(options.domain === undefined ? {} : { domain: options.domain }),
          ...(options.testRecipient === undefined
            ? {}
            : { testRecipients: options.testRecipient }),
        });

        emit(created, options, () => {
          const note =
            created.mode === "live"
              ? "It sends for real."
              : created.testRecipients.length === 0
                ? "Sends loop back to it and are never delivered."
                : `Sends loop back to it unless every recipient matches ${created.testRecipients.join(", ")}.`;
          return (
            `Created ${created.env} (${created.mode}). ${note}\n` +
            `Mint it a key with: MAILWORKER_ENV=${created.id} mailworker keys create …\n`
          );
        });
      },
    );

  env
    .command("recipients")
    .description("Set the addresses a test environment really sends to.")
    .argument("<id>", "environment id, from env ls")
    .argument("[patterns...]", "addresses or *@domain patterns; none keeps all mail inside")
    .option("--json")
    .action(async (id: string, patterns: string[], options: OutputOptions) => {
      const updated = await client().patch<EnvironmentDto>(
        `/v1/environments/${encodeURIComponent(id)}`,
        { testRecipients: patterns },
      );
      emit(updated, options, () =>
        updated.testRecipients.length === 0
          ? `${updated.env}: all mail stays inside.\n`
          : `${updated.env}: really sends to ${updated.testRecipients.join(", ")}.\n`,
      );
    });

  env
    .command("ls")
    .option("--json")
    .description("List the environments of this project.")
    .action(async (options: OutputOptions) => {
      const { items } = await client().get<{ items: EnvironmentDto[] }>("/v1/environments");
      emit({ items }, options, () =>
        items.length === 0
          ? "No environments yet.\n"
          : `${items.map((item) => `${item.env}\t${item.mode}\t${item.id}`).join("\n")}\n`,
      );
    });

  return env;
}
