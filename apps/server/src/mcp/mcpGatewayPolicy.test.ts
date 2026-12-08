import { assert, it } from "@effect/vitest";
import { DEFAULT_SERVER_SETTINGS, McpServerName } from "@t3tools/contracts";

import { gatewayStillAllows } from "./mcpGatewayPolicy.ts";

const settingsWith = (url: string, authorization: string) => ({
  ...DEFAULT_SERVER_SETTINGS,
  mcpGatewayEnabled: true,
  mcpServers: {
    [McpServerName.make("notes")]: {
      enabled: true,
      access: "read-write" as const,
      transport: {
        type: "http" as const,
        url,
        headers: [{ name: "Authorization", value: authorization, sensitive: true }],
      },
    },
  },
});

const routed = {
  name: McpServerName.make("notes"),
  access: "read-write" as const,
  transport: {
    type: "http" as const,
    url: "https://notes.example/mcp",
    headers: [{ name: "Authorization", value: "Bearer abc123", sensitive: true }],
  },
};

it("allows a route whose config is the configured one with its references expanded", () => {
  const thread = { projectId: null };
  // Sessions route the expanded config; settings keep the references.
  assert.isTrue(
    gatewayStillAllows(settingsWith("${NOTES_URL}", "Bearer ${TOKEN}"), thread, routed),
  );
  assert.isTrue(
    gatewayStillAllows(settingsWith("https://notes.example/mcp", "Bearer abc123"), thread, routed),
  );
  // A changed literal ends the route, as before.
  assert.isFalse(
    gatewayStillAllows(settingsWith("https://notes.example/mcp", "Bearer other"), thread, routed),
  );
  assert.isFalse(
    gatewayStillAllows(settingsWith("${NOTES_URL}", "Token ${TOKEN}"), thread, routed),
  );
});

it("ends a route when access or declared read-only tools change", () => {
  const thread = { projectId: null };
  const readOnlyRouted = {
    ...routed,
    access: "read-only" as const,
    readOnlyTools: ["lookup"],
  };
  const readOnlySettings = (access: "read-only" | "read-write", tools: ReadonlyArray<string>) => ({
    ...DEFAULT_SERVER_SETTINGS,
    mcpGatewayEnabled: true,
    mcpServers: {
      [McpServerName.make("notes")]: {
        enabled: true,
        access,
        readOnlyTools: tools,
        transport: {
          type: "http" as const,
          url: "https://notes.example/mcp",
          headers: [{ name: "Authorization", value: "Bearer abc123", sensitive: true }],
        },
      },
    },
  });
  assert.isTrue(
    gatewayStillAllows(readOnlySettings("read-only", ["lookup"]), thread, readOnlyRouted),
  );
  // A widened declaration must not keep running under the old, narrower route.
  assert.isFalse(
    gatewayStillAllows(readOnlySettings("read-only", ["lookup", "write"]), thread, readOnlyRouted),
  );
  // Neither may switching the server back to read-write leave a read-only relay in place.
  assert.isFalse(
    gatewayStillAllows(readOnlySettings("read-write", ["lookup"]), thread, readOnlyRouted),
  );
});
