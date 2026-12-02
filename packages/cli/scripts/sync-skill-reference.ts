import { writeFileSync } from "node:fs";
import { AGENT_HELP } from "@cli/agent-help";
import { BEGIN, END, HEADER, SKILL_REFERENCE } from "@cli/skill-reference";

writeFileSync(SKILL_REFERENCE, `${HEADER}${BEGIN}\n\n${AGENT_HELP}\n${END}\n`);
process.stdout.write(`${SKILL_REFERENCE}\n`);
