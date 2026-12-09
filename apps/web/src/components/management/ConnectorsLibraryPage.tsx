/* oxlint-disable t3code/no-untranslated-copy -- local Chinese connector library copy */
import type { EnvironmentId, ThreadId, ThreadToolOverrides } from "@t3tools/contracts";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { withThreadToolOverride } from "@t3tools/shared/agentTools";
import { Link2Icon, PlusIcon, SearchIcon } from "lucide-react";
import { useState } from "react";

import { useMcpServerDialog } from "../settings/McpServerDialog";
import { serverEnvironment } from "../../state/server";
import { McpServerIcon } from "../McpServerIcon";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Switch } from "../ui/switch";
import { ManagementSectionHeader } from "./ManagementPage";

interface ConnectorCardData {
  readonly id: string;
  readonly name: string;
  readonly summary: string;
  readonly transportType: "stdio" | "http" | null;
  readonly configScope: "global" | "project";
  readonly settingsEnabled: boolean;
  readonly enabled: boolean;
  readonly taskEnabled: boolean | null;
  readonly error: string | undefined;
}

export function ConnectorsLibraryPage({
  environmentId,
  threadId,
  threadOverrides,
  onSetThreadToolOverrides,
  recommendedConnectorIds,
}: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId | null;
  readonly threadOverrides: ThreadToolOverrides | undefined;
  readonly onSetThreadToolOverrides: ((next: ThreadToolOverrides) => Promise<boolean>) | undefined;
  readonly recommendedConnectorIds: ReadonlyArray<string>;
}) {
  const [query, setQuery] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId));
  const configs = settings?.mcpServers ?? {};
  const names = new Set(Object.keys(configs));
  const listAtom = serverEnvironment.toolsList({
    environmentId,
    input: threadId === null ? {} : { threadId },
  });
  const listResult = useAtomValue(listAtom);
  const refresh = useAtomRefresh(listAtom);
  const list = AsyncResult.getOrElse(listResult, () => null);
  const servers = useMcpServerDialog({
    environmentId,
    names,
    onAdded: () => {
      refresh();
      setActionError(null);
    },
  });

  const known: ConnectorCardData[] = (list?.mcpServers ?? []).map((server) => ({
    id: server.name,
    name: server.name,
    summary: server.summary,
    transportType: server.transportType ?? null,
    configScope: server.configScope ?? "global",
    settingsEnabled: server.settingsEnabled,
    enabled: server.enabled,
    taskEnabled: server.taskEnabled ?? null,
    error: undefined,
  }));
  const knownIds = new Set(known.map((connector) => connector.id));
  const recommended = new Set(recommendedConnectorIds);
  const cards: ConnectorCardData[] = [...known];
  for (const id of recommendedConnectorIds) {
    if (knownIds.has(id)) continue;
    cards.push({
      id,
      name: id,
      summary: "专家推荐，但当前环境尚未配置同名连接器。",
      transportType: null,
      configScope: "global",
      settingsEnabled: false,
      enabled: false,
      taskEnabled: null,
      error: undefined,
    });
  }

  const normalized = query.trim().toLowerCase();
  const visible = cards.filter((connector) =>
    normalized.length === 0
      ? true
      : `${connector.name} ${connector.summary} ${connector.id}`.toLowerCase().includes(normalized),
  );

  const changeSession = async (connector: ConnectorCardData, enabled: boolean) => {
    setActionError(null);
    if (!threadId || !onSetThreadToolOverrides) {
      setActionError("请先打开一个对话，再为本会话启用连接器。");
      return;
    }
    setSavingId(connector.id);
    const next = withThreadToolOverride(
      threadOverrides,
      "mcpServers",
      connector.id,
      enabled,
      connector.settingsEnabled,
    );
    const saved = await onSetThreadToolOverrides(next);
    setSavingId(null);
    if (!saved) setActionError("会话连接器开关保存失败，请重试。");
    else refresh();
  };

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 overflow-y-auto px-4 py-4 sm:px-5">
      <ManagementSectionHeader
        title="连接器"
        description="为当前环境添加 MCP 连接器；已连接的连接器可按需接入本会话。"
        actions={
          <Button type="button" size="sm" onClick={() => servers.add()}>
            <PlusIcon />
            自定义连接器
          </Button>
        }
      />

      <div className="flex flex-wrap items-center gap-2">
        <label className="relative min-w-48 flex-1">
          <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            className="h-8 w-full rounded-lg border border-input bg-background pl-8 pr-3 text-sm outline-none transition-shadow focus:ring-2 focus:ring-ring focus:ring-inset"
            placeholder="搜索连接器"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <span className="text-2xs text-muted-foreground">
          已连接{" "}
          {cards.filter((connector) => connector.settingsEnabled && connector.enabled).length} 个
        </span>
      </div>

      {actionError !== null ? (
        <div
          role="alert"
          className="rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-xs text-destructive"
        >
          {actionError}
        </div>
      ) : null}
      {listResult._tag === "Failure" ? (
        <div className="rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-xs text-destructive">
          连接器加载失败，请重试。
        </div>
      ) : null}

      {listResult.waiting && list === null ? (
        <div className="py-16 text-center text-sm text-muted-foreground">正在加载连接器…</div>
      ) : visible.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border/80 px-6 py-16 text-center">
          <Link2Icon className="size-8 text-muted-foreground/50" />
          <p className="text-sm font-medium">暂无连接器</p>
          <p className="max-w-md text-xs leading-5 text-muted-foreground">
            点击“自定义连接器”添加 MCP 服务器；也可以先在设置 → 工具中添加。
          </p>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map((connector) => {
            const configured = names.has(connector.id);
            const connected = configured && connector.settingsEnabled && connector.enabled;
            return (
              <article
                key={connector.id}
                className="flex min-h-40 flex-col rounded-xl border border-border/70 bg-card p-4"
              >
                <div className="flex items-start gap-3">
                  <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted/60 ring-1 ring-black/5 ring-inset dark:ring-white/10">
                    <McpServerIcon
                      icon={undefined}
                      command={connector.transportType === "stdio"}
                      className="size-4.5"
                    />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <h3 className="truncate text-sm font-semibold">{connector.name}</h3>
                      {recommended.has(connector.id) ? (
                        <Badge variant="warning" size="sm">
                          专家推荐
                        </Badge>
                      ) : null}
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                      {connector.summary}
                    </p>
                  </div>
                  <Badge
                    variant={connected ? "success" : configured ? "outline" : "secondary"}
                    size="sm"
                  >
                    {connected
                      ? "已连接"
                      : configured
                        ? connector.enabled
                          ? "已连接"
                          : "已停用"
                        : "未配置"}
                  </Badge>
                </div>
                <p className="mt-2 text-2xs text-muted-foreground">
                  {connector.transportType === "stdio"
                    ? "本地进程 (stdio)"
                    : connector.transportType === "http"
                      ? "远程服务 (http)"
                      : "未配置传输"}
                  {" · "}
                  {connector.configScope === "project" ? "项目连接器" : "环境连接器"}
                </p>
                <div className="mt-auto flex items-center justify-between gap-2 border-t border-border/60 pt-3">
                  {threadId !== null && connected ? (
                    <label className="flex items-center gap-2 text-2xs text-muted-foreground">
                      <Switch
                        size="sm"
                        checked={connector.taskEnabled === true}
                        disabled={savingId === connector.id}
                        aria-label={`${connector.name} 本会话启用`}
                        onCheckedChange={(checked) => void changeSession(connector, checked)}
                      />
                      本会话
                    </label>
                  ) : (
                    <span className="text-2xs text-muted-foreground">
                      {connected ? "已连接" : "添加后可连接"}
                    </span>
                  )}
                  {configured ? (
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      onClick={() => {
                        const config = configs[connector.id];
                        if (config !== undefined) servers.edit(connector.id, config);
                      }}
                    >
                      管理
                    </Button>
                  ) : (
                    <Button type="button" size="xs" onClick={() => servers.add()}>
                      添加
                    </Button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
      {servers.dialog}
    </div>
  );
}
