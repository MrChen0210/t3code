import { expect, it } from "@effect/vitest";

import { makeCli, makeCoreSubcommands, makeExtensionCommands, runCliCommand } from "./binCli.ts";

type IsAny<T> = 0 extends 1 & T ? true : false;
const cliIsNotAny: IsAny<ReturnType<typeof makeCli>> = false;
const runIsNotAny: IsAny<ReturnType<typeof runCliCommand>> = false;

it("keeps the core and extension command boundaries in original order", () => {
  const core = makeCoreSubcommands();
  const extension = makeExtensionCommands();
  expect(core.map((command) => command.name)).toEqual([
    "help",
    "acp-mcp-bridge",
    "acp-mcp-call",
    "start",
    "serve",
    "app",
    "pair",
    "auth",
    "environment",
    "browser",
    "project",
    "thread",
    "feedback",
  ]);
  expect(extension.map((command) => command.name)).toEqual([
    "workflow",
    "up",
    "status",
    "service",
    "update",
    "install",
    "uninstall",
    "__service-launcher",
    "__claude-history",
    "__speech-worker",
    "__ssh-helper",
    "__service-preflight",
    "theme",
    "trace",
    "doctor",
    "policy",
    "triage",
    "connect",
  ]);
  expect(cliIsNotAny).toBe(false);
  expect(runIsNotAny).toBe(false);
  const run = runCliCommand(makeCli());
  expect(run).toBeDefined();
});
