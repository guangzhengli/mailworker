import { AGENT_HELP } from "@cli/agent-help";
import { capabilitiesCommand } from "@cli/capabilities";
import { ApiError, type Client, createClient } from "@cli/client";
import { ConfigError, resolveConfig } from "@cli/config";
import { envCommand } from "@cli/environments";
import { UsageError } from "@cli/errors";
import { inboxCommand } from "@cli/inbox";
import { identitiesCommand, keysCommand, webhooksCommand } from "@cli/keys";
import { importCommand } from "@cli/mbox";
import {
  getCommand,
  injectCommand,
  labelsCommand,
  lsCommand,
  noteCommand,
  notesCommand,
  readAllCommand,
  seenCommand,
  updateCommand,
} from "@cli/messages";
import {
  approveCommand,
  doctorCommand,
  issuesCommand,
  rejectCommand,
  reopenCommand,
  resolveCommand,
  sendCommand,
  statusCommand,
} from "@cli/send";
import { tailCommand, waitCommand } from "@cli/wait";
import { ExitCode } from "@mailworker/contract";
import { Command, CommanderError } from "commander";

export function buildProgram(makeClient: (options: GlobalOptions) => Client): Command {
  const program = new Command("mailworker")
    .description("Programmatic inboxes that send and receive real email")
    .option("--url <url>", "the deployment to talk to (or MAILWORKER_URL)")
    .option("--token <token>", "API key (or MAILWORKER_TOKEN, which is safer)")
    .option("--env <name>", "target another environment of this project (or MAILWORKER_ENV)")
    .enablePositionalOptions()
    .showHelpAfterError();

  const client = () => makeClient(program.opts<GlobalOptions>());

  program.addCommand(inboxCommand(client));
  program.addCommand(importCommand(client));
  program.addCommand(capabilitiesCommand(client));
  program.addCommand(lsCommand(client));
  program.addCommand(getCommand(client));
  program.addCommand(seenCommand(client));
  program.addCommand(readAllCommand(client));
  program.addCommand(updateCommand(client));
  program.addCommand(labelsCommand(client));
  program.addCommand(noteCommand(client));
  program.addCommand(notesCommand(client));
  program.addCommand(waitCommand(client));
  program.addCommand(tailCommand(client));
  program.addCommand(injectCommand(client));
  program.addCommand(sendCommand(client));
  program.addCommand(statusCommand(client));
  program.addCommand(approveCommand(client));
  program.addCommand(rejectCommand(client));
  program.addCommand(issuesCommand(client));
  program.addCommand(resolveCommand(client));
  program.addCommand(reopenCommand(client));
  program.addCommand(doctorCommand(client));
  program.addCommand(envCommand(client));
  program.addCommand(keysCommand(client));
  program.addCommand(identitiesCommand(client));
  program.addCommand(webhooksCommand(client));

  program
    .command("help")
    .description("Show help; --agent prints the compact reference for an LLM")
    .option("--agent", "the whole surface in one page, with exit codes")
    .action((options: { agent?: boolean }) => {
      process.stdout.write(options.agent === true ? AGENT_HELP : program.helpInformation());
    });

  return program;
}

export interface GlobalOptions {
  url?: string;
  token?: string;
  env?: string;
}

export async function run(argv: readonly string[]): Promise<number> {
  const program = buildProgram((options) =>
    createClient(
      resolveConfig({
        ...options,
        ...(options.env === undefined ? {} : { environment: options.env }),
      }),
    ),
  );

  try {
    await program.parseAsync(argv, { from: "user" });
    return process.exitCode === undefined ? ExitCode.OK : Number(process.exitCode);
  } catch (error) {
    if (error instanceof CommanderError) {
      // `--help` and `--version` come through here as "errors" with code 0.
      return error.exitCode === 0 ? ExitCode.OK : ExitCode.USAGE;
    }
    if (error instanceof ConfigError) {
      process.stderr.write(`${error.message}\n`);
      return ExitCode.AUTH;
    }
    if (error instanceof UsageError) {
      process.stderr.write(`${error.message}\n`);
      return ExitCode.USAGE;
    }
    if (error instanceof ApiError) {
      process.stderr.write(`${error.message}\n`);
      return error.exitCode;
    }
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return ExitCode.ERROR;
  }
}
