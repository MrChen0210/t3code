/* oxlint-disable t3code/no-untranslated-copy -- local Chinese connector manager copy */
import type { ConnectorView } from "@t3tools/contracts";
import { Link2Icon, PlusIcon, SearchIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../ui/button";
import { Dialog, DialogHeader, DialogPopup, DialogTitle } from "../ui/dialog";

type ConnectorFilter = "all" | "configured" | "unconfigured" | "disabled";

const FILTERS: ReadonlyArray<{ id: ConnectorFilter; label: string }> = [
  { id: "all", label: "全部" },
  { id: "configured", label: "已配置" },
  { id: "unconfigured", label: "未配置" },
  { id: "disabled", label: "已停用" },
];

function statusLabel(connector: ConnectorView): string {
  switch (connector.connectionStatus) {
    case "unconfigured":
      return "未配置";
    case "disabled":
      return "已停用";
    case "disconnected":
      return "未连接";
    case "unavailable":
      return "不可用";
    case "error":
      return "配置错误";
  }
}

function accessLabel(connector: ConnectorView): string {
  return connector.access === "read-only" ? "只读" : "读写";
}

function scopeLabel(connector: ConnectorView): string {
  if (connector.effectiveSource === "task") return "任务覆盖";
  if (connector.effectiveSource === "project") return "项目覆盖";
  if (connector.effectiveSource === "global") return "全局";
  return "未设置";
}

export function ComposerConnectorsPage({
  open,
  onOpenChange,
  connectors = [],
  onSetTaskEnabled,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly connectors?: ReadonlyArray<ConnectorView> | undefined;
  readonly onSetTaskEnabled?: ((name: string, enabled: boolean) => Promise<boolean>) | undefined;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<ConnectorFilter>("all");
  const [selectedId, setSelectedId] = useState<string | null>(connectors[0]?.id ?? null);
  const normalized = query.trim().toLowerCase();
  const visible = connectors.filter((connector) => {
    if (
      filter === "configured" &&
      connector.globalEnabled === null &&
      connector.projectEnabled === null
    )
      return false;
    if (filter === "unconfigured" && connector.connectionStatus !== "unconfigured") return false;
    if (filter === "disabled" && connector.connectionStatus !== "disabled") return false;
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
            <Button type="button" size="sm" variant="secondary" disabled>
              <PlusIcon className="size-3.5" />
              添加自定义连接器（后续接入）
            </Button>
          </div>
          <div className="grid min-h-0 flex-1 gap-3 overflow-hidden sm:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
            <div className="min-h-0 overflow-y-auto rounded border border-border/60 p-2">
              {visible.length === 0 ? (
                <div className="flex flex-col items-center gap-2 py-10 text-center">
                  <Link2Icon className="size-6 text-muted-foreground/60" />
                  <p className="text-sm text-muted-foreground">暂无连接器配置</p>
                  <p className="max-w-sm text-xs text-muted-foreground/80">
                    当前客户端暂未读取到连接器配置。连接、断开、工具发现与作用域写入将在后续接入。
                  </p>
                </div>
              ) : (
                visible.map((connector) => (
                  <button
                    key={connector.id}
                    type="button"
                    className={`mb-1 block w-full rounded px-2 py-2 text-left text-xs ${selected?.id === connector.id ? "bg-accent" : "hover:bg-accent/40"}`}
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
                    <span className="mt-0.5 block text-2xs text-muted-foreground/80">
                      {connector.category} · {scopeLabel(connector)}
                    </span>
                  </button>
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
                    <dt className="text-muted-foreground">状态</dt>
                    <dd>{statusLabel(selected)}</dd>
                    <dt className="text-muted-foreground">权限</dt>
                    <dd data-testid="muse-access">{accessLabel(selected)}</dd>
                    {selected.access === "read-only" ? (
                      <>
                        <dt className="text-muted-foreground">只读工具</dt>
                        <dd data-testid="muse-read-only-tools">
                          {selected.readOnlyTools === undefined ||
                          selected.readOnlyTools.length === 0
                            ? "未声明（本会话无可用工具）"
                            : selected.readOnlyTools.join("、")}
                        </dd>
                      </>
                    ) : null}
                    <dt className="text-muted-foreground">作用域</dt>
                    <dd>{scopeLabel(selected)}</dd>
                    <dt className="text-muted-foreground">传输</dt>
                    <dd>{selected.transportType ?? "未配置"}</dd>
                  </dl>
                  <div className="mt-3 rounded bg-muted/40 p-2">
                    <p className="font-medium">工具</p>
                    <p className="mt-1 text-muted-foreground">
                      {selected.toolsDiscovery === "not-checked"
                        ? "工具发现：未检查（后续接入）"
                        : `${selected.tools.length} 个工具`}
                    </p>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-1">
                    <Button
                      type="button"
                      size="xs"
                      variant="default"
                      disabled={selected.taskEnabled === true || onSetTaskEnabled === undefined}
                      onClick={() => void onSetTaskEnabled?.(selected.name, true)}
                    >
                      本会话启用
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="ghost"
                      disabled={selected.taskEnabled !== true || onSetTaskEnabled === undefined}
                      onClick={() => void onSetTaskEnabled?.(selected.name, false)}
                    >
                      本会话停用
                    </Button>
                    <Button
                      type="button"
                      size="xs"
                      variant="destructive"
                      disabled={selected.taskEnabled !== true || onSetTaskEnabled === undefined}
                      onClick={() => void onSetTaskEnabled?.(selected.name, false)}
                    >
                      撤销会话授权
                    </Button>
                  </div>
                  <p className="mt-1 text-2xs text-muted-foreground">
                    推荐与已连接不等于授权；只有本会话启用后才向当前会话的工具列表发放授权。
                  </p>
                </>
              )}
            </div>
          </div>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
