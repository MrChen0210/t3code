import { describe, expect, it } from "vite-plus/test";

import {
  PI_T3_MCP_EXTENSION_SOURCE,
  T3_PI_EXPERT_INSTRUCTIONS_FILE_ENV,
} from "./mcpExtensionSource.ts";
import { buildPiRpcLaunch } from "./mcpInjection.ts";

describe("Pi expert system prompt seam", () => {
  it("passes the per-session expert file to the T3 Pi extension", () => {
    const launch = buildPiRpcLaunch({
      launchArgs: [],
      environment: {},
      mcpSession: undefined,
      extensionPath: "/tmp/pi-t3-mcp-extension.ts",
      expertInstructionsFile: "/tmp/pi-expert.txt",
    });
    expect(launch.env[T3_PI_EXPERT_INSTRUCTIONS_FILE_ENV]).toBe("/tmp/pi-expert.txt");
  });

  it("does not set the env without an expert file", () => {
    const launch = buildPiRpcLaunch({
      launchArgs: [],
      environment: {},
      mcpSession: undefined,
      extensionPath: "/tmp/pi-t3-mcp-extension.ts",
    });
    expect(launch.env[T3_PI_EXPERT_INSTRUCTIONS_FILE_ENV]).toBeUndefined();
  });

  it("reads the per-session file inside before_agent_start and appends after T3 instructions", () => {
    expect(PI_T3_MCP_EXTENSION_SOURCE).toContain("before_agent_start");
    expect(PI_T3_MCP_EXTENSION_SOURCE).toContain("EXPERT_INSTRUCTIONS_FILE_ENV");
    expect(PI_T3_MCP_EXTENSION_SOURCE).toContain("ORCHESTRATION_INSTRUCTIONS +");
    expect(PI_T3_MCP_EXTENSION_SOURCE).toContain("expertInstructions");
  });
});
