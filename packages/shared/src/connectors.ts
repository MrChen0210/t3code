import type {
  ConnectorView,
  McpServerConfig,
  McpServerProjectOverride,
  ThreadToolOverrides,
} from "@t3tools/contracts";
import { mcpServerTransportSummary } from "@t3tools/contracts";

export interface ConnectorConfigEntry {
  readonly name: string;
  readonly config: McpServerConfig;
}

export interface ConnectorTemplateEntry {
  readonly id: string;
  readonly name: string;
  readonly summary: string;
  readonly category: string;
  readonly source: string;
}

export interface ConnectorViewInput {
  readonly global: ReadonlyArray<ConnectorConfigEntry>;
  readonly project?:
    | ReadonlyArray<{
        readonly name: string;
        readonly config: McpServerProjectOverride;
      }>
    | undefined;
  readonly task?: ThreadToolOverrides["mcpServers"] | undefined;
  readonly templates?: ReadonlyArray<ConnectorTemplateEntry> | undefined;
}

const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const SHELL_LIKE = /[&|;<>`$(){}[\]]/;

function invalidName(name: string): string | undefined {
  if (name.trim().length === 0) return "连接器标识为空";
  if (name.length > 64) return "连接器标识过长";
  if (!NAME_PATTERN.test(name)) return "连接器标识格式无效";
  return undefined;
}

function transportError(config: McpServerConfig | McpServerProjectOverride): string | undefined {
  const transport = config.transport;
  if (transport === undefined) return undefined;
  if (transport.type === "stdio") {
    if (transport.command.trim().length === 0) return "本地命令为空";
    if (/\s/.test(transport.command) || SHELL_LIKE.test(transport.command)) {
      return "本地命令必须是单个可执行文件，不能是整段 shell 字符串";
    }
    return undefined;
  }
  try {
    const parsed = new URL(transport.url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "远程地址协议无效";
  } catch {
    return "远程地址格式无效";
  }
  return undefined;
}

/**
 * Pure derivation from already-resolved MCP configuration. It never probes a
 * session, so a configured connector is "disconnected", never "connected".
 * Tool and recent-use fields stay empty until a real discovery exists.
 */
export function buildConnectorViews(input: ConnectorViewInput): ReadonlyArray<ConnectorView> {
  const global = new Map<string, McpServerConfig>();
  const errors = new Map<string, string>();
  for (const entry of input.global) {
    const nameError = invalidName(entry.name);
    if (nameError !== undefined) {
      errors.set(entry.name || `invalid-${errors.size}`, nameError);
      continue;
    }
    if (global.has(entry.name)) {
      errors.set(entry.name, "连接器标识重复");
      continue;
    }
    const configError = transportError(entry.config);
    if (configError !== undefined) errors.set(entry.name, configError);
    global.set(entry.name, entry.config);
  }
  const project = new Map<string, McpServerProjectOverride>();
  for (const entry of input.project ?? []) {
    const nameError = invalidName(entry.name);
    if (nameError !== undefined) {
      errors.set(entry.name || `invalid-${errors.size}`, nameError);
      continue;
    }
    if (project.has(entry.name)) {
      errors.set(entry.name, "连接器项目覆盖重复");
      continue;
    }
    const configError = transportError(entry.config);
    if (configError !== undefined) errors.set(entry.name, configError);
    project.set(entry.name, entry.config);
  }

  const names = [...new Set([...global.keys(), ...project.keys(), ...errors.keys()])].sort(
    (left, right) => left.localeCompare(right),
  );
  const views: ConnectorView[] = [];
  for (const name of names) {
    const globalConfig = global.get(name);
    const projectConfig = project.get(name);
    if (globalConfig === undefined && projectConfig === undefined) {
      views.push({
        id: name,
        name,
        summary: "连接器配置无效",
        category: "自定义",
        source: "配置",
        transportType: null,
        configScope: "global",
        access: "read-write",
        connectionStatus: "error",
        enabled: false,
        effectiveSource: "default",
        globalEnabled: null,
        projectEnabled: null,
        taskEnabled: null,
        tools: [],
        toolsDiscovery: "not-checked",
        recentUsedAt: null,
        error: errors.get(name) ?? "连接器配置缺失",
      });
      continue;
    }
    const effectiveTransport = projectConfig?.transport ?? globalConfig?.transport;
    const globalEnabled = globalConfig?.enabled ?? null;
    const projectEnabled = projectConfig?.enabled ?? null;
    const taskEnabled = input.task?.[name];
    const enabled = taskEnabled ?? projectEnabled ?? globalEnabled ?? false;
    const effectiveSource =
      taskEnabled !== undefined
        ? "task"
        : projectEnabled !== null
          ? "project"
          : globalEnabled !== null
            ? "global"
            : "default";
    const transport = effectiveTransport;
    const unavailable = globalConfig === undefined && projectConfig?.transport === undefined;
    const error = errors.get(name) ?? (unavailable ? "连接器配置缺失" : undefined);
    views.push({
      id: name,
      name,
      summary: error
        ? "连接器配置无效"
        : transport
          ? mcpServerTransportSummary(transport)
          : "未配置传输",
      category: "自定义",
      source: projectConfig !== undefined ? "项目配置" : "全局配置",
      transportType: transport?.type ?? null,
      configScope: projectConfig?.transport !== undefined ? "project" : "global",
      access: projectConfig?.access ?? globalConfig?.access ?? "read-write",
      ...(() => {
        const readOnlyTools = projectConfig?.readOnlyTools ?? globalConfig?.readOnlyTools;
        return readOnlyTools === undefined ? {} : { readOnlyTools };
      })(),
      connectionStatus: unavailable
        ? "unavailable"
        : error
          ? "error"
          : enabled
            ? "disconnected"
            : "disabled",
      enabled,
      effectiveSource,
      globalEnabled,
      projectEnabled,
      taskEnabled: taskEnabled ?? null,
      tools: [],
      toolsDiscovery: "not-checked",
      recentUsedAt: null,
      ...(error === undefined ? {} : { error }),
    });
  }
  for (const template of input.templates ?? []) {
    views.push({
      id: template.id,
      name: template.name,
      summary: template.summary,
      category: template.category,
      source: template.source,
      transportType: null,
      configScope: "global",
      access: "read-write",
      connectionStatus: "unconfigured",
      enabled: false,
      effectiveSource: "default",
      globalEnabled: null,
      projectEnabled: null,
      taskEnabled: null,
      tools: [],
      toolsDiscovery: "not-checked",
      recentUsedAt: null,
    });
  }
  return views;
}
