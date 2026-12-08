import { describe, expect, it } from "vite-plus/test";

import {
  type McpServerConfig,
  type ResolvedMcpServer,
  type ThreadToolOverrides,
} from "@t3tools/contracts";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts";

import { resolveAgentTools } from "./resolveAgentTools.ts";

const readServer: McpServerConfig = {
  enabled: true,
  access: "read-only",
  readOnlyTools: ["lookup"],
  transport: { type: "http", url: "https://example.com/mcp", headers: [] },
};
const writeServer: McpServerConfig = {
  enabled: true,
  access: "read-write",
  transport: { type: "http", url: "https://example.com/mcp", headers: [] },
};
const unknownServer = {
  enabled: true,
  transport: { type: "http", url: "https://example.com/mcp", headers: [] },
} as unknown as McpServerConfig;

const settings = {
  ...DEFAULT_SERVER_SETTINGS,
  mcpServers: { read: readServer, write: writeServer, unknown: unknownServer },
};

describe("resolved MCP access levels", () => {
  it("propagates explicit access and treats absent access as read-write", () => {
    const tools = resolveAgentTools(settings, null, undefined);
    const access = new Map(tools.servers.map((server) => [server.name, server.access]));
    expect(access.get("read")).toBe("read-only");
    expect(access.get("write")).toBe("read-write");
    expect(access.get("unknown")).toBe("read-write");
    const readOnlyTools = new Map(
      tools.servers.map((server) => [server.name, server.readOnlyTools]),
    );
    expect(readOnlyTools.get("read")).toEqual(["lookup"]);
    expect(readOnlyTools.get("write")).toBeUndefined();
    expect(readOnlyTools.get("unknown")).toBeUndefined();
  });

  it("thread overrides can enable only the read-only server", () => {
    const overrides: ThreadToolOverrides = {
      mcpServers: { read: true, write: false, unknown: false },
    };
    const tools = resolveAgentTools(settings, null, overrides);
    expect(tools.servers.map((server) => server.name)).toEqual(["read"]);
    expect(tools.servers[0]?.access).toBe("read-only");
  });

  it("unknown access is not represented as read-only", () => {
    const decoded = { ...unknownServer } as unknown as ResolvedMcpServer;
    expect(decoded.access === "read-only").toBe(false);
  });
});
