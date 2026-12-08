import * as Schema from "effect/Schema";

export const ConnectorConnectionStatus = Schema.Literals([
  "unconfigured",
  "disabled",
  "disconnected",
  "unavailable",
  "error",
]);
export type ConnectorConnectionStatus = typeof ConnectorConnectionStatus.Type;

export const ConnectorView = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  summary: Schema.String,
  category: Schema.String,
  source: Schema.String,
  transportType: Schema.NullOr(Schema.Literals(["stdio", "http"])),
  configScope: Schema.Literals(["global", "project"]),
  access: Schema.Literals(["read-only", "read-write"]),
  /** Tools its read-only mode may run, as its manifest declares them. */
  readOnlyTools: Schema.optionalKey(Schema.Array(Schema.String)),
  connectionStatus: ConnectorConnectionStatus,
  enabled: Schema.Boolean,
  effectiveSource: Schema.Literals(["global", "project", "task", "default"]),
  globalEnabled: Schema.NullOr(Schema.Boolean),
  projectEnabled: Schema.NullOr(Schema.Boolean),
  taskEnabled: Schema.NullOr(Schema.Boolean),
  tools: Schema.Array(Schema.Struct({ name: Schema.String, description: Schema.String })),
  toolsDiscovery: Schema.Literal("not-checked"),
  recentUsedAt: Schema.NullOr(Schema.String),
  error: Schema.optional(Schema.String),
});
export type ConnectorView = typeof ConnectorView.Type;
