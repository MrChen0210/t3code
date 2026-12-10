/* oxlint-disable t3code/no-untranslated-copy -- local Chinese connector manager copy */
import type {
  AgentToolsList,
  ConnectorView,
  EnvironmentId,
  ThreadId,
  ThreadToolOverrides,
} from "@t3tools/contracts";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { Link2Icon, PlusIcon, SearchIcon } from "lucide-react";
import { useState } from "react";
import { Switch } from "../ui/switch";
import { useThreadToolOverrides } from "./useThreadToolOverrides";
import { serverEnvironment } from "../../state/server";
import { Button } from "../ui/button";
import { Dialog, DialogHeader, DialogPopup, DialogTitle } from "../ui/dialog";

type ConnectorFilter = "all" | "recommended" | "connected" | "session";

const FILTERS: ReadonlyArray<{ id: ConnectorFilter; label: string }> = [
  { id: "all", label: "全部" },
  { id: "recommended", label: "专家推荐" },
  { id: "connected", label: "已连接" },
  { id: "session", label: "本会话已启用" },
];

function statusLabel(connector: ConnectorView): string {
  switch (connector.connectionStatus) {
    case "unconfigured":
      return "未配置";
    case "disabled":
      return connector.settingsEnabled === true ? "已连接 · 停用" : "已停用";
    case "disconnected":
      return "已连接";
    case "unavailable":
      return "不可用";
    case "error":
      return "配置错误";
  }
}

function transportLabel(connector: ConnectorView): string {
  if (connector.transportType === "stdio") return "本地进程 (stdio)";
  if (connector.transportType === "http") return "远程服务 (http)";
  return "未配置传输";
}

function isConnected(connector: ConnectorView): boolean {
  return (
    connector.transportType !== null &&
    connector.connectionStatus !== "unavailable" &&
    connector.connectionStatus !== "error"
  );
}

function sessionLabel(connector: ConnectorView): string {
  if (connector.taskEnabled === true) return "本会话已启用";
  if (connector.taskEnabled === false) return "本会话已停用";
  return connector.enabled ? "继承启用" : "继承停用";
}

function settingsEnabledFor(connector: ConnectorView): boolean {
  return connector.settingsEnabled ?? connector.projectEnabled ?? connector.globalEnabled ?? false;
}

export function ComposerConnectorsPage({
  open,
  onOpenChange,
  connectors = [],
  recommendedConnectorIds = [],
  threadId = null,
  threadOverrides,
  onSetThreadToolOverrides,
  draftMode = false,
  onRefresh,
  loading = false,
  loadError = null,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly connectors?: ReadonlyArray<ConnectorView> | undefined;
  readonly recommendedConnectorIds?: ReadonlyArray<string> | undefined;
  readonly threadId?: ThreadId | null | undefined;
  readonly threadOverrides?: ThreadToolOverrides | undefined;
  readonly onSetThreadToolOverrides?: ((next: ThreadToolOverrides) => Promise<boolean>) | undefined;
  readonly draftMode?: boolean | undefined;
  readonly onRefresh?: (() => void) | undefined;
  readonly loading?: boolean | undefined;
  readonly loadError?: string | null | undefined;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ConnectorFilter>("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const overrideWriter = useThreadToolOverrides({
    threadId,
    threadOverrides,
    draftMode,
    onSetThreadToolOverrides,
  });
  const recommended = new Set(recommendedConnectorIds);
  const normalized = query.trim().toLowerCase();
  const visible = connectors.filter((connector) => {
    if (filter === "recommended" && !recommended.has(connector.id)) return false;
    if (filter === "connected" && !isConnected(connector)) return false;
    if (filter === "session" && !connector.enabled) return false;
    if (
      normalized.length > 0 &&
      !`${connector.name} ${connector.summary} ${connector.category} ${connector.id}`
        .toLowerCase()
        .includes(normalized)
    ) {
      return false;
    }
    return true;
  });
  const selected = visible.find((connector) => connector.id === selectedId) ?? null;

  const changeSession = async (connector: ConnectorView, enabled: boolean) => {
    setActionError(null);
    if ((!threadId && !draftMode) || !onSetThreadToolOverrides) {
      setActionError("请先打开一个对话，再为本会话启用连接器。");
      return;
    }
    if (!isConnected(connector)) {
      setActionError("该连接器尚未配置，请先在设置中添加并启用。");
      return;
    }
    setSaving(true);
    const saved = await overrideWriter.setOne(
      "mcpServers",
      connector.id,
      enabled,
      settingsEnabledFor(connector),
    );
    setSaving(false);
    if (!saved) {
      setActionError("会话连接器开关保存失败，请重试。");
      return;
    }
    onRefresh?.();
  };

  const restoreInherited = async (connector: ConnectorView) => {
    const settingsEnabled = settingsEnabledFor(connector);
    await changeSession(connector, settingsEnabled);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-h-[90vh] w-[min(72rem,calc(100vw-2rem))] max-w-none overflow-hidden">
        <DialogHeader>
          <DialogTitle>连接器管理</DialogTitle>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden">
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative min-w-48 flex-1">
              <SearchIcon className="pointer-events-none absolute top-2 left-2 size-3.5 text-muted-foreground" />
              <input
                className="h-8 w-full rounded-md border border-border bg-background pr-2 pl-7 text-sm"
                placeholder="搜索连接器"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            {FILTERS.map(({ id, label }) => (
              <button
                key={id}
                type="button"
                aria-pressed={filter === id}
                className={`rounded px-2 py-1 text-xs ${filter === id ? "bg-accent font-medium" : "text-muted-foreground"}`}
                onClick={() => setFilter(id)}
              >
                {label}
              </button>
            ))}
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={!threadId && !draftMode}
              onClick={() =>
                void overrideWriter.setMany(
                  "mcpServers",
                  connectors
                    .filter((connector) => isConnected(connector))
                    .map((connector) => ({
                      name: connector.id,
                      on: false,
                      settingsEnabled: settingsEnabledFor(connector),
                    })),
                )
              }
            >
              全部关闭本会话
            </Button>
            <Button type="button" size="sm" variant="secondary" disabled>
              <PlusIcon className="size-3.5" />
              添加自定义连接器（后续接入）
            </Button>
          </div>
          <p className="text-2xs text-muted-foreground">
            「已连接」表示配置可用；当前版本尚未探测真实服务连通性。选中专家只提供推荐，工具授权仍需在此显式启用。
          </p>
          {loadError !== null ? (
            <div className="rounded border border-destructive/30 bg-destructive/10 px-2 py-1 text-xs text-destructive">
              {loadError}
            </div>
          ) : null}
          {actionError !== null ? (
            <div className="rounded border border-destructive/30 bg-destructive/10 px-2 py-1 text-xs text-destructive">
              {actionError}
            </div>
          ) : null}
          <div className="grid min-h-0 flex-1 gap-3 overflow-hidden sm:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
            <div className="min-h-0 overflow-y-auto rounded border border-border/60 p-2">
              {loading && connectors.length === 0 ? (
                <div className="py-10 text-center text-sm text-muted-foreground">
                  正在加载连接器…
                </div>
              ) : connectors.length === 0 ? (
                <div className="flex flex-col items-center gap-2 py-10 text-center">
                  <Link2Icon className="size-6 text-muted-foreground/60" />
                  <p className="text-sm text-muted-foreground">暂无连接器配置</p>
                  <p className="max-w-sm text-xs text-muted-foreground/80">
                    请先在设置中添加并启用 MCP 连接器，再回到这里为当前会话显式启用。
                  </p>
                </div>
              ) : visible.length === 0 ? (
                <p className="py-10 text-center text-sm text-muted-foreground">没有匹配的连接器</p>
              ) : (
                visible.map((connector) => (
                  <div
                    key={connector.id}
                    className={`mb-1 flex items-start gap-2 rounded px-2 py-2 text-xs ${selected?.id === connector.id ? "bg-accent" : "hover:bg-accent/40"}`}
                  >
                    <button
                      type="button"
                      className="min-w-0 flex-1 text-left"
                      onClick={() => setSelectedId(connector.id)}
                    >
                      <span className="flex items-center justify-between gap-2">
                        <span className="truncate font-medium">{connector.name}</span>
                        <span className="shrink-0 text-2xs text-muted-foreground">
                          {statusLabel(connector)}
                        </span>
                      </span>
                      <span className="mt-0.5 line-clamp-1 text-muted-foreground">
                        {connector.summary}
                      </span>
                      <span className="mt-1 flex flex-wrap gap-1">
                        {recommended.has(connector.id) ? (
                          <span className="rounded bg-muted px-1.5 py-0.5 text-2xs">专家推荐</span>
                        ) : null}
                        <span className="rounded bg-muted px-1.5 py-0.5 text-2xs">
                          {isConnected(connector) ? "已连接" : "未配置"}
                        </span>
                        <span className="rounded bg-muted px-1.5 py-0.5 text-2xs">
                          {sessionLabel(connector)}
                        </span>
                      </span>
                    </button>
                    <Switch
                      size="sm"
                      checked={connector.enabled}
                      disabled={
                        !isConnected(connector) ||
                        (!threadId && !draftMode) ||
                        !onSetThreadToolOverrides
                      }
                      aria-label={`${connector.name} 本会话开关`}
                      title={isConnected(connector) ? undefined : "该连接器尚未配置"}
                      onCheckedChange={(checked) => void changeSession(connector, checked)}
                    />
                  </div>
                ))
              )}
            </div>
            <div className="min-h-0 overflow-y-auto rounded border border-border/60 p-3 text-xs">
              {selected === null ? (
                <p className="text-muted-foreground">请选择连接器查看详情</p>
              ) : (
                <>
                  <h3 className="text-sm font-medium">{selected.name}</h3>
                  <p className="mt-1 text-muted-foreground">{selected.summary}</p>
                  <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-2 gap-y-1">
                    <dt className="text-muted-foreground">连接状态</dt>
                    <dd>{statusLabel(selected)}</dd>
                    <dt className="text-muted-foreground">配置作用域</dt>
                    <dd>{selected.configScope === "project" ? "项目覆盖" : "全局配置"}</dd>
                    <dt className="text-muted-foreground">传输</dt>
                    <dd>{transportLabel(selected)}</dd>
                    <dt className="text-muted-foreground">本会话</dt>
                    <dd>{sessionLabel(selected)}</dd>
                    <dt className="text-muted-foreground">工具授权</dt>
                    <dd>{selected.enabled ? "已加入当前会话" : "未加入当前会话"}</dd>
                  </dl>
                  {recommended.has(selected.id) ? (
                    <p className="mt-2 rounded bg-muted/40 px-2 py-1 text-2xs text-muted-foreground">
                      当前专家推荐此连接器；推荐不会自动授权工具。
                    </p>
                  ) : null}
                  {selected.connectionStatus === "unconfigured" ? (
                    <p className="mt-2 rounded bg-warning/10 px-2 py-1 text-2xs text-warning-foreground">
                      该连接器尚未配置。请先在设置中添加同名连接器，再为本会话显式启用。
                    </p>
                  ) : null}
                  {selected.error !== undefined ? (
                    <p className="mt-2 text-2xs text-destructive">{selected.error}</p>
                  ) : null}
                  <div className="mt-3 flex flex-wrap gap-1">
                    {isConnected(selected) ? (
                      <Button
                        type="button"
                        size="xs"
                        variant="secondary"
                        disabled={saving}
                        onClick={() => void changeSession(selected, !selected.enabled)}
                      >
                        {selected.enabled ? "停用本会话" : "启用本会话"}
                      </Button>
                    ) : (
                      <Button type="button" size="xs" variant="ghost" disabled>
                        未配置，无法启用
                      </Button>
                    )}
                    {selected.taskEnabled !== null && selected.taskEnabled !== undefined ? (
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        disabled={saving}
                        onClick={() => void restoreInherited(selected)}
                      >
                        恢复继承
                      </Button>
                    ) : null}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </DialogPopup>
    </Dialog>
  );
}

export function ComposerConnectorsManager({
  open,
  onOpenChange,
  environmentId,
  threadId,
  threadOverrides,
  onSetThreadToolOverrides,
  recommendedConnectorIds,
  draftMode = false,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId | null;
  readonly threadOverrides: ThreadToolOverrides | undefined;
  readonly onSetThreadToolOverrides: ((next: ThreadToolOverrides) => Promise<boolean>) | undefined;
  readonly recommendedConnectorIds: ReadonlyArray<string>;
  readonly draftMode?: boolean | undefined;
}) {
  if (!open) {
    return <ComposerConnectorsPage open={false} onOpenChange={onOpenChange} />;
  }
  return (
    <ComposerConnectorsRegistry
      onOpenChange={onOpenChange}
      environmentId={environmentId}
      threadId={threadId}
      threadOverrides={threadOverrides}
      onSetThreadToolOverrides={onSetThreadToolOverrides}
      recommendedConnectorIds={recommendedConnectorIds}
      draftMode={draftMode}
    />
  );
}

function ComposerConnectorsRegistry({
  onOpenChange,
  environmentId,
  threadId,
  threadOverrides,
  onSetThreadToolOverrides,
  recommendedConnectorIds,
  draftMode = false,
}: {
  readonly onOpenChange: (open: boolean) => void;
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId | null;
  readonly threadOverrides: ThreadToolOverrides | undefined;
  readonly onSetThreadToolOverrides: ((next: ThreadToolOverrides) => Promise<boolean>) | undefined;
  readonly recommendedConnectorIds: ReadonlyArray<string>;
  readonly draftMode?: boolean | undefined;
}) {
  const listAtom = serverEnvironment.toolsList({
    environmentId,
    input: threadId === null || draftMode ? {} : { threadId },
  });
  const listResult = useAtomValue(listAtom);
  const refresh = useAtomRefresh(listAtom);
  const list = AsyncResult.getOrElse(listResult, () => null) as AgentToolsList | null;
  const views: ConnectorView[] = (list?.mcpServers ?? []).map((server) => {
    const taskEnabled = threadOverrides?.mcpServers?.[server.name] ?? server.taskEnabled ?? null;
    const enabled = taskEnabled ?? server.enabled;
    return {
      id: server.name,
      name: server.name,
      summary: server.summary,
      category: server.configScope === "project" ? "项目连接器" : "环境连接器",
      source: server.definedBy === "project" ? "项目配置" : "全局配置",
      transportType: server.transportType ?? null,
      configScope: server.configScope ?? "global",
      connectionStatus: !server.settingsEnabled
        ? "disabled"
        : enabled
          ? "disconnected"
          : "disabled",
      enabled,
      settingsEnabled: server.settingsEnabled,
      effectiveSource:
        taskEnabled !== null
          ? "task"
          : server.projectEnabled !== null && server.projectEnabled !== undefined
            ? "project"
            : server.globalEnabled !== null && server.globalEnabled !== undefined
              ? "global"
              : "default",
      globalEnabled: server.globalEnabled ?? null,
      projectEnabled: server.projectEnabled ?? null,
      taskEnabled,
      tools: [],
      toolsDiscovery: "not-checked",
      recentUsedAt: null,
    };
  });
  const known = new Set(views.map((view) => view.id));
  for (const id of recommendedConnectorIds) {
    if (known.has(id)) continue;
    views.push({
      id,
      name: id,
      summary: "专家推荐，但当前环境尚未配置同名连接器",
      category: "专家推荐",
      source: "专家推荐",
      transportType: null,
      configScope: "global",
      connectionStatus: "unconfigured",
      enabled: false,
      settingsEnabled: false,
      effectiveSource: "default",
      globalEnabled: null,
      projectEnabled: null,
      taskEnabled: null,
      tools: [],
      toolsDiscovery: "not-checked",
      recentUsedAt: null,
    });
  }
  return (
    <ComposerConnectorsPage
      open
      onOpenChange={onOpenChange}
      connectors={views}
      recommendedConnectorIds={recommendedConnectorIds}
      threadId={threadId}
      threadOverrides={threadOverrides}
      onSetThreadToolOverrides={onSetThreadToolOverrides}
      draftMode={draftMode}
      onRefresh={refresh}
      loading={listResult.waiting && list === null}
      loadError={listResult._tag === "Failure" ? "连接器加载失败，请重试。" : null}
    />
  );
}
