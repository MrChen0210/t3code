import { assert, it } from "@effect/vitest";
import { DEFAULT_SERVER_SETTINGS, McpServerName } from "@t3tools/contracts";

import { gatewayCandidate, gatewayStillAllows } from "./mcpGatewayPolicy.ts";
import { resolveAgentTools } from "./resolveAgentTools.ts";

const settingsWith = (url: string, authorization: string, enabled = true) => ({
  ...DEFAULT_SERVER_SETTINGS,
  mcpGatewayEnabled: true,
  mcpServers: {
    [McpServerName.make("notes")]: {
      enabled,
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

it("refuses a revoked session without widening another session", () => {
  const enabled = settingsWith("https://notes.example/mcp", "Bearer abc123");
  // The configuration alone is not an authorization: the thread must still have the switch on.
  assert.isTrue(gatewayStillAllows(enabled, { projectId: null }, routed));
  assert.isFalse(
    gatewayStillAllows(
      enabled,
      { projectId: null, toolOverrides: { mcpServers: { notes: false } } },
      routed,
    ),
  );
  assert.isUndefined(
    gatewayCandidate(
      enabled,
      { projectId: null, toolOverrides: { mcpServers: { notes: false } } },
      "notes",
    ),
  );
  // Revoking in one thread leaves the environment's other sessions untouched.
  assert.deepEqual(resolveAgentTools(enabled, null, { mcpServers: { notes: false } }).servers, []);
  assert.deepEqual(
    resolveAgentTools(enabled, null, undefined).servers.map((server) => server.name),
    ["notes"],
  );

  // An explicit session switch can enable a server settings leave off, and only that session gets it.
  const disabled = settingsWith("https://notes.example/mcp", "Bearer abc123", false);
  assert.isFalse(gatewayStillAllows(disabled, { projectId: null }, routed));
  assert.isTrue(
    gatewayStillAllows(
      disabled,
      { projectId: null, toolOverrides: { mcpServers: { notes: true } } },
      routed,
    ),
  );
});

it("runs explicit enable → tool call → revoke on one read-only connector", () => {
  const settings = settingsWith("https://notes.example/mcp", "Bearer abc123", false);
  const enabledThread = { projectId: null, toolOverrides: { mcpServers: { notes: true } } };
  assert.deepEqual(
    resolveAgentTools(settings, null, enabledThread.toolOverrides).servers.map(
      (server) => server.name,
    ),
    ["notes"],
  );
  assert.isTrue(gatewayStillAllows(settings, enabledThread, routed));

  const revokedThread = { projectId: null, toolOverrides: { mcpServers: { notes: false } } };
  assert.deepEqual(resolveAgentTools(settings, null, revokedThread.toolOverrides).servers, []);
  assert.isFalse(gatewayStillAllows(settings, revokedThread, routed));
});
