import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";

import { ConnectorView } from "@t3tools/contracts";
import { buildConnectorViews } from "./connectors.ts";

const stdio = (enabled = true) => ({
  enabled,
  access: "read-write" as const,
  transport: {
    type: "stdio" as const,
    command: "npx",
    args: ["-y", "example-mcp"],
    env: [{ name: "TOKEN", value: "super-secret", sensitive: true }],
  },
});

const http = (enabled = true) => ({
  enabled,
  access: "read-write" as const,
  transport: {
    type: "http" as const,
    url: "https://example.com/mcp",
    headers: [{ name: "Authorization", value: "Bearer secret", sensitive: true }],
  },
});

const decode = Schema.decodeUnknownSync(ConnectorView);

describe("buildConnectorViews", () => {
  it("derives a disconnected connector without tools or recent use", () => {
    const views = buildConnectorViews({ global: [{ name: "example", config: stdio() }] });
    expect(views).toHaveLength(1);
    expect(decode(views[0])).toMatchObject({
      id: "example",
      connectionStatus: "disconnected",
      enabled: true,
      effectiveSource: "global",
      globalEnabled: true,
      projectEnabled: null,
      taskEnabled: null,
      tools: [],
      toolsDiscovery: "not-checked",
      recentUsedAt: null,
    });
    expect(JSON.stringify(views)).not.toContain("super-secret");
    expect(JSON.stringify(views)).not.toContain("Bearer secret");
  });

  it("resolves task > project > global and falls back when layers clear", () => {
    const global = [{ name: "example", config: stdio(false) }];
    const project = [{ name: "example", config: { enabled: true, access: "read-write" as const } }];
    const taskOn = buildConnectorViews({ global, project, task: { example: true } });
    expect(taskOn[0]).toMatchObject({
      enabled: true,
      effectiveSource: "task",
      globalEnabled: false,
      projectEnabled: true,
      taskEnabled: true,
    });
    const taskOff = buildConnectorViews({ global, project, task: { example: false } });
    expect(taskOff[0]).toMatchObject({ connectionStatus: "disabled", effectiveSource: "task" });
    const projectWins = buildConnectorViews({ global, project });
    expect(projectWins[0]).toMatchObject({ enabled: true, effectiveSource: "project" });
    const globalWins = buildConnectorViews({ global, project: [] });
    expect(globalWins[0]).toMatchObject({
      enabled: false,
      effectiveSource: "global",
      connectionStatus: "disabled",
    });
  });

  it("supports project-only configs and reports a project switch without a config as unavailable", () => {
    const onlyProject = buildConnectorViews({
      global: [],
      project: [
        {
          name: "project-only",
          config: { enabled: true, access: "read-write", transport: http().transport },
        },
      ],
    });
    expect(onlyProject[0]).toMatchObject({
      configScope: "project",
      connectionStatus: "disconnected",
      effectiveSource: "project",
    });
    const switchOnly = buildConnectorViews({
      global: [],
      project: [{ name: "missing", config: { enabled: true, access: "read-write" } }],
    });
    expect(switchOnly[0]).toMatchObject({
      connectionStatus: "unavailable",
      error: "连接器配置缺失",
    });
  });

  it("reports invalid names, duplicate ids, shell-like commands and invalid URLs as structured errors", () => {
    const views = buildConnectorViews({
      global: [
        { name: "dup", config: stdio() },
        { name: "dup", config: stdio() },
        { name: "bad name", config: stdio() },
        {
          name: "shell",
          config: {
            enabled: true,
            access: "read-write",
            transport: { type: "stdio", command: "sh -c rm -rf /", args: [], env: [] },
          },
        },
        {
          name: "url",
          config: {
            enabled: true,
            access: "read-write",
            transport: { type: "http", url: "not a url", headers: [] },
          },
        },
      ],
    });
    for (const name of ["dup", "bad name", "shell", "url"]) {
      const view = views.find((candidate) => candidate.name === name);
      expect(view?.connectionStatus).toBe("error");
      expect(view?.error?.length).toBeGreaterThan(0);
    }
    expect(JSON.stringify(views)).not.toContain("rm -rf");
  });

  it("keeps templates explicitly unconfigured and handles empty/old input", () => {
    const templates = buildConnectorViews({
      global: [],
      templates: [
        { id: "tpl", name: "通用模板", summary: "未配置", category: "通用", source: "模板" },
      ],
    });
    expect(templates[0]).toMatchObject({
      connectionStatus: "unconfigured",
      enabled: false,
      tools: [],
      recentUsedAt: null,
    });
    expect(buildConnectorViews({ global: [] })).toEqual([]);
    expect(buildConnectorViews({ global: [], task: undefined })).toEqual([]);
  });
});
