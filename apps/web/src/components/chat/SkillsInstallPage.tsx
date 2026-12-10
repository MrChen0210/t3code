/* oxlint-disable t3code/no-untranslated-copy -- local Chinese skills manager copy */
import * as React from "react";
import type {
  EnvironmentId,
  ProjectId,
  SkillInstallPreview,
  SkillInstallSource,
  SkillMarketItem,
  SkillLibraryRecord,
  SkillMarketResult,
  SkillMarketTab,
} from "@t3tools/contracts";
import { useAtomCommand } from "../../state/use-atom-command";
import { skillDeploy } from "../../state/skillDeployment";
import { skillLibraryInstall, skillLibraryScan, skillMarketList } from "../../state/skillLibrary";
import type { SkillsManagerAgent } from "./skillsManagerLogic";
import { chooseAgentTarget } from "./skillsManagerLogic";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";

type InstallTab = "market" | "local" | "git";
type LocalMode = "folder" | "zip";

interface SkillsInstallPageProps {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly agents: ReadonlyArray<SkillsManagerAgent>;
  readonly records: ReadonlyArray<SkillLibraryRecord>;
  readonly onBack: () => void;
  readonly onInstalled: () => void;
  readonly pickFolder?: (() => Promise<string | null>) | undefined;
  readonly pickSkillArchive?: (() => Promise<string | null>) | undefined;
}

const MARKET_TABS: ReadonlyArray<{ id: SkillMarketTab; label: string }> = [
  { id: "all", label: "全部" },
  { id: "trending", label: "趋势" },
  { id: "hot", label: "热门" },
];

function formatInstalls(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return String(value);
}

export function SkillsInstallPage({
  environmentId,
  projectId,
  agents,
  records,
  onBack,
  onInstalled,
  pickFolder,
  pickSkillArchive,
}: SkillsInstallPageProps) {
  const scanSource = useAtomCommand(skillLibraryScan, { reportFailure: false });
  const installSource = useAtomCommand(skillLibraryInstall, { reportFailure: false });
  const loadMarket = useAtomCommand(skillMarketList, { reportFailure: false });
  const deploy = useAtomCommand(skillDeploy, { reportFailure: false });
  const [tab, setTab] = React.useState<InstallTab>("market");
  const [marketTab, setMarketTab] = React.useState<SkillMarketTab>("all");
  const [marketQuery, setMarketQuery] = React.useState("");
  const [marketSource, setMarketSource] = React.useState("");
  const [market, setMarket] = React.useState<SkillMarketResult | null>(null);
  const [marketLimit, setMarketLimit] = React.useState(24);
  const [marketLoading, setMarketLoading] = React.useState(false);
  const [localMode, setLocalMode] = React.useState<LocalMode>("folder");
  const [folderPath, setFolderPath] = React.useState("");
  const [zipPath, setZipPath] = React.useState("");
  const [gitUrl, setGitUrl] = React.useState("");
  const [gitRef, setGitRef] = React.useState("");
  const [gitSubdir, setGitSubdir] = React.useState("");
  const [preview, setPreview] = React.useState<SkillInstallPreview | null>(null);
  const [marketPending, setMarketPending] = React.useState<SkillMarketItem | null>(null);
  const [previewLoading, setPreviewLoading] = React.useState(false);
  const [conflictPolicy, setConflictPolicy] = React.useState<"keep" | "replace" | "rename">("keep");
  const [renameTo, setRenameTo] = React.useState("");
  const [selectedAgents, setSelectedAgents] = React.useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [notice, setNotice] = React.useState<string | null>(null);
  const installedMarket = new Set(
    records
      .filter((record) => record.sourceType === "market" && record.sourceUrl)
      .map((record) => `${record.sourceUrl}|${record.name.toLowerCase()}`),
  );

  const fetchMarket = async (
    nextTab = marketTab,
    nextQuery = marketQuery,
    nextSource = marketSource,
  ) => {
    setMarketLoading(true);
    setError(null);
    const result = await loadMarket({
      environmentId,
      input: {
        tab: nextTab,
        ...(nextQuery.trim() ? { query: nextQuery.trim() } : {}),
        ...(nextSource ? { source: nextSource } : {}),
      },
    });
    setMarketLoading(false);
    if (result._tag === "Failure") setError("无法读取 skills.sh 市场");
    else if (!result.value.ok) setError(result.value.error ?? "无法读取 skills.sh 市场");
    else setMarket(result.value);
  };

  /* oxlint-disable t3code/no-unreasoned-state-sync, react/exhaustive-effect-dependencies, react/set-state-in-effect -- one-shot public skills.sh load when the install view opens */
  React.useEffect(() => {
    if (tab === "market" && market === null && !marketLoading) void fetchMarket();
  }, [tab, market, marketLoading]);
  /* oxlint-enable t3code/no-unreasoned-state-sync, react/exhaustive-effect-dependencies, react/set-state-in-effect */

  const scan = async (source: SkillInstallSource) => {
    setError(null);
    setNotice(null);
    setBusy(true);
    const result = await scanSource({ environmentId, input: { source } });
    setBusy(false);
    if (result._tag === "Failure") {
      setError("扫描技能失败");
      return;
    }
    if (!result.value.ok || !result.value.preview) {
      setError(result.value.error ?? "扫描技能失败");
      return;
    }
    setPreview(result.value.preview);
    setConflictPolicy(result.value.preview.nameConflictRecordId ? "keep" : "keep");
    setRenameTo(result.value.preview.nameConflictName ? `${result.value.preview.name}-2` : "");
    setSelectedAgents(new Set());
  };

  const beginMarketInstall = async (item: SkillMarketItem) => {
    setMarketPending(item);
    setPreview(null);
    setPreviewLoading(true);
    setBusy(true);
    setError(null);
    setNotice(null);
    const result = await scanSource({
      environmentId,
      input: {
        source: { kind: "market", source: item.source, skillId: item.skillId, name: item.name },
      },
    });
    setBusy(false);
    setPreviewLoading(false);
    if (result._tag === "Failure") {
      setError("扫描技能失败");
      return;
    }
    if (!result.value.ok || !result.value.preview) {
      setError(result.value.error ?? "扫描技能失败");
      return;
    }
    setPreview(result.value.preview);
    setConflictPolicy(result.value.preview.nameConflictRecordId ? "keep" : "keep");
    setRenameTo(
      result.value.preview.nameConflictName ? `${result.value.preview.nameConflictName}-2` : "",
    );
    setSelectedAgents(new Set());
  };

  const scanFolder = async () => {
    if (!pickFolder) {
      setError("当前环境不支持选择本地文件夹");
      return;
    }
    const path = await pickFolder();
    if (path) {
      setFolderPath(path);
      await scan({ kind: "folder", path });
    }
  };

  const scanZip = async () => {
    if (!pickSkillArchive) {
      if (!zipPath.trim()) {
        setError("请填写 ZIP 文件的绝对路径");
        return;
      }
      await scan({ kind: "zip", path: zipPath.trim() });
      return;
    }
    const path = await pickSkillArchive();
    if (path) {
      setZipPath(path);
      await scan({ kind: "zip", path });
    }
  };

  const scanGit = async () => {
    if (!gitUrl.trim()) {
      setError("请填写 Git 仓库地址");
      return;
    }
    await scan({
      kind: "git",
      url: gitUrl.trim(),
      ...(gitRef.trim() ? { ref: gitRef.trim() } : {}),
      ...(gitSubdir.trim() ? { subdir: gitSubdir.trim() } : {}),
    });
  };

  const marketInstalled = (item: SkillMarketItem): boolean =>
    installedMarket.has(`https://github.com/${item.source}.git|${item.name.toLowerCase()}`);

  const install = async () => {
    if (!preview) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    const result = await installSource({
      environmentId,
      input: {
        source: preview.source,
        ...(preview.nameConflictRecordId ? { conflictPolicy } : {}),
        ...(preview.nameConflictRecordId && conflictPolicy === "rename" ? { renameTo } : {}),
      },
    });
    if (result._tag === "Failure" || !result.value.ok || !result.value.record) {
      setBusy(false);
      setError(result._tag === "Success" ? (result.value.error ?? "安装失败") : "安装失败");
      return;
    }
    const record = result.value.record;
    const assignmentResults: string[] = [];
    for (const provider of selectedAgents) {
      const agent = agents.find((candidate) => candidate.provider === provider);
      const target = agent ? chooseAgentTarget(agent, projectId) : undefined;
      if (!agent || !target) {
        assignmentResults.push(`${provider}: 无可用部署目标`);
        continue;
      }
      const deployed = await deploy({
        environmentId,
        input: { libraryRecordId: record.id, targetId: target.id },
      });
      if (deployed._tag === "Failure" || !deployed.value.ok) {
        assignmentResults.push(`${agent.name}: 分配失败`);
      } else {
        assignmentResults.push(`${agent.name}: 已分配`);
      }
    }
    setBusy(false);
    setPreview(null);
    setNotice(
      `安装成功：${record.name}${result.value.duplicate ? "（已存在同内容技能）" : ""}${assignmentResults.length > 0 ? `；${assignmentResults.join("，")}` : "；未分配 Agent"}`,
    );
    onInstalled();
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 border-b border-border pb-2">
        <Button type="button" variant="ghost" size="sm" onClick={onBack}>
          ← 返回技能库
        </Button>
        <h2 className="text-base font-semibold">安装 Skills</h2>
        <div className="ml-auto flex items-center gap-1">
          {(["market", "local", "git"] as const).map((id) => (
            <button
              key={id}
              type="button"
              className={`rounded-md px-3 py-1.5 text-sm ${tab === id ? "bg-accent font-medium" : "text-muted-foreground hover:bg-accent/40"}`}
              onClick={() => setTab(id)}
            >
              {id === "market" ? "浏览榜单" : id === "local" ? "本地安装" : "Git 安装"}
            </button>
          ))}
        </div>
      </div>

      {error !== null ? (
        <div className="rounded border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          {error}
        </div>
      ) : null}
      {notice !== null ? (
        <div className="rounded border border-success/30 bg-success/10 px-3 py-2 text-xs text-success-foreground">
          {notice}
        </div>
      ) : null}

      {tab === "market" ? (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            <div className="flex rounded-md border border-border p-0.5">
              {MARKET_TABS.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  className={`rounded px-3 py-1 text-xs ${marketTab === entry.id ? "bg-accent font-medium" : "text-muted-foreground"}`}
                  onClick={() => {
                    setMarketTab(entry.id);
                    void fetchMarket(entry.id, marketQuery, marketSource);
                  }}
                >
                  {entry.label}
                </button>
              ))}
            </div>
            <input
              className="h-8 min-w-56 flex-1 rounded-md border border-border bg-background px-2 text-sm"
              placeholder="搜索 skills.sh 市场…"
              value={marketQuery}
              onChange={(event) => setMarketQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") void fetchMarket(marketTab, marketQuery, marketSource);
              }}
            />
            <select
              className="h-8 rounded-md border border-border bg-background px-2 text-xs"
              value={marketSource}
              onChange={(event) => {
                setMarketSource(event.target.value);
                void fetchMarket(marketTab, marketQuery, event.target.value);
              }}
            >
              <option value="">全部来源</option>
              {(market?.view?.sources ?? []).map((source) => (
                <option key={source} value={source}>
                  @{source}
                </option>
              ))}
            </select>
            <Button type="button" size="sm" variant="ghost" onClick={() => void fetchMarket()}>
              刷新
            </Button>
          </div>
          {marketLoading ? (
            <p className="py-10 text-center text-sm text-muted-foreground">正在读取 skills.sh…</p>
          ) : null}
          {!marketLoading && market?.view && market.view.items.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">没有匹配的技能</p>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {(market?.view?.items ?? []).slice(0, marketLimit).map((item: SkillMarketItem) => (
              <div
                key={item.id}
                className="flex min-h-36 flex-col rounded-lg border border-border bg-card p-3"
              >
                <div className="flex items-start gap-2">
                  <span className="flex size-8 items-center justify-center rounded-md bg-muted text-xs font-semibold">
                    {item.name.slice(0, 2).toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">{item.name}</p>
                    <p className="truncate text-xs text-muted-foreground">@{item.source}</p>
                  </div>
                  <Badge variant="outline" size="sm">
                    下载 {formatInstalls(item.installs)}
                  </Badge>
                </div>
                <div className="mt-auto flex items-center justify-between pt-3">
                  <span className="text-2xs text-muted-foreground">
                    {item.installable ? "GitHub 来源" : "非 GitHub 来源，暂不可直接安装"}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    disabled={!item.installable || busy || marketInstalled(item)}
                    onClick={() => void beginMarketInstall(item)}
                  >
                    {busy ? "准备中…" : "安装"}
                  </Button>
                </div>
              </div>
            ))}
          </div>
          {!marketLoading && (market?.view?.items.length ?? 0) > marketLimit ? (
            <div className="flex justify-center pt-1">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setMarketLimit((current) => current + 24)}
              >
                显示更多技能
              </Button>
            </div>
          ) : null}
          {market?.view?.limitations?.length ? (
            <p className="mt-3 text-2xs text-muted-foreground">
              {market.view.limitations.join("；")}
            </p>
          ) : null}
        </div>
      ) : null}

      {tab === "local" ? (
        <div className="max-w-2xl space-y-4">
          <div className="flex gap-1">
            {(["folder", "zip"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                className={`rounded px-3 py-1.5 text-sm ${localMode === mode ? "bg-accent font-medium" : "text-muted-foreground"}`}
                onClick={() => setLocalMode(mode)}
              >
                {mode === "folder" ? "本地 SKILL.md" : "ZIP 安装"}
              </button>
            ))}
          </div>
          {localMode === "folder" ? (
            <div className="space-y-2 rounded-lg border border-border p-4">
              <p className="text-sm">
                选择一个包含 SKILL.md 的技能文件夹，也可直接填写 SKILL.md
                的绝对路径。安装前会扫描文件数量、大小、脚本与符号链接。
              </p>
              <div className="flex gap-2">
                <input
                  className="h-8 flex-1 rounded-md border border-border bg-background px-2 text-sm"
                  placeholder="技能文件夹或 SKILL.md 绝对路径"
                  value={folderPath}
                  onChange={(event) => setFolderPath(event.target.value)}
                />
                <Button
                  type="button"
                  size="sm"
                  onClick={() =>
                    void (folderPath.trim().length > 0
                      ? scan({ kind: "folder", path: folderPath.trim() })
                      : pickFolder
                        ? scanFolder()
                        : scan({ kind: "folder", path: "" }))
                  }
                  disabled={busy}
                >
                  {folderPath.trim().length > 0
                    ? "扫描路径"
                    : pickFolder
                      ? "选择文件夹"
                      : "扫描路径"}
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-2 rounded-lg border border-border p-4">
              <p className="text-sm">
                选择 ZIP 技能包。会校验
                SKILL.md、路径穿越、符号链接/重解析点、文件大小与数量，不执行任何脚本。
              </p>
              <div className="flex gap-2">
                <input
                  className="h-8 flex-1 rounded-md border border-border bg-background px-2 text-sm"
                  placeholder="ZIP 文件绝对路径"
                  value={zipPath}
                  onChange={(event) => setZipPath(event.target.value)}
                />
                <Button type="button" size="sm" onClick={() => void scanZip()} disabled={busy}>
                  {pickSkillArchive ? "选择 ZIP" : "扫描 ZIP"}
                </Button>
              </div>
            </div>
          )}
        </div>
      ) : null}

      {tab === "git" ? (
        <div className="max-w-3xl space-y-2 rounded-lg border border-border p-4">
          <p className="text-sm">
            从 GitHub / Git 仓库浅克隆到隔离临时目录，扫描后确认再安装。私有仓库请由系统 Git
            凭据处理，本页面不索要令牌。
          </p>
          <label className="block text-xs text-muted-foreground">
            Git 仓库 URL
            <input
              className="mt-1 h-8 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground"
              placeholder="https://github.com/owner/repo.git"
              value={gitUrl}
              onChange={(event) => setGitUrl(event.target.value)}
            />
          </label>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="block text-xs text-muted-foreground">
              分支或标签（可选）
              <input
                className="mt-1 h-8 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground"
                placeholder="main 或 v1.0.0"
                value={gitRef}
                onChange={(event) => setGitRef(event.target.value)}
              />
            </label>
            <label className="block text-xs text-muted-foreground">
              子目录（可选）
              <input
                className="mt-1 h-8 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground"
                placeholder="skills/my-skill"
                value={gitSubdir}
                onChange={(event) => setGitSubdir(event.target.value)}
              />
            </label>
          </div>
          <Button type="button" size="sm" onClick={() => void scanGit()} disabled={busy}>
            浅克隆并扫描
          </Button>
        </div>
      ) : null}

      {preview !== null || marketPending !== null ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-h-[85vh] w-[min(52rem,92vw)] overflow-y-auto rounded-xl border border-border bg-popover p-5 shadow-xl">
            {previewLoading ? (
              <div className="flex min-h-44 flex-col items-center justify-center gap-3">
                <span className="size-7 animate-spin rounded-full border-2 border-muted border-t-primary" />
                <h3 className="text-lg font-semibold">正在准备安装</h3>
                <p className="text-sm text-muted-foreground">
                  正在获取「{marketPending?.name ?? "技能"}」的文件并校验内容，请稍候…
                </p>
                <p className="text-2xs text-muted-foreground/70">
                  大型仓库可能需要几十秒，请勿关闭窗口
                </p>
              </div>
            ) : preview !== null ? (
              <>
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h3 className="text-lg font-semibold">{preview.name}</h3>
                    <p className="mt-1 text-sm text-muted-foreground">{preview.description}</p>
                  </div>
                  <Badge variant={preview.duplicate ? "success" : "outline"}>
                    {preview.duplicate ? "已安装" : "待安装"}
                  </Badge>
                </div>
                <div className="mt-4 grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                  <div className="rounded-md bg-muted/40 p-2">
                    文件 <strong>{preview.fileCount}</strong>
                  </div>
                  <div className="rounded-md bg-muted/40 p-2">
                    大小 <strong>{Math.ceil(preview.totalBytes / 1024)} KB</strong>
                  </div>
                  <div className="rounded-md bg-muted/40 p-2">
                    脚本 <strong>{preview.scriptCount}</strong>
                  </div>
                  <div className="rounded-md bg-muted/40 p-2">
                    二进制 <strong>{preview.binaryCount}</strong>
                  </div>
                </div>
                {preview.warnings.length > 0 ? (
                  <ul className="mt-3 space-y-1 rounded-md border border-warning/30 bg-warning/10 p-2 text-xs">
                    {preview.warnings.map((warning) => (
                      <li key={warning}>⚠ {warning}</li>
                    ))}
                  </ul>
                ) : null}
                <details className="mt-3 text-xs">
                  <summary className="cursor-pointer text-muted-foreground">
                    文件清单（{preview.fileCount}）
                  </summary>
                  <ul className="mt-1 max-h-40 overflow-y-auto rounded bg-muted/30 p-2 font-mono">
                    {preview.files.slice(0, 200).map((file) => (
                      <li key={file.relativePath}>
                        {file.relativePath} · {file.size} B · {file.kind}
                      </li>
                    ))}
                  </ul>
                </details>
                {preview.nameConflictRecordId ? (
                  <div className="mt-3 rounded-md border border-warning/30 bg-warning/10 p-2 text-xs">
                    <p>已存在同名技能「{preview.nameConflictName}」，内容不同。请选择处理方式：</p>
                    <div className="mt-2 flex flex-wrap gap-3">
                      {(["keep", "replace", "rename"] as const).map((policy) => (
                        <label key={policy} className="flex items-center gap-1">
                          <input
                            type="radio"
                            checked={conflictPolicy === policy}
                            onChange={() => setConflictPolicy(policy)}
                          />
                          {policy === "keep"
                            ? "保留现有（取消）"
                            : policy === "replace"
                              ? "替换现有"
                              : "改名导入"}
                        </label>
                      ))}
                    </div>
                    {conflictPolicy === "rename" ? (
                      <input
                        className="mt-2 h-8 w-full rounded border border-border bg-background px-2 text-sm"
                        value={renameTo}
                        onChange={(event) => setRenameTo(event.target.value)}
                        placeholder="新名称"
                      />
                    ) : null}
                  </div>
                ) : null}
                <div className="mt-3">
                  <p className="text-xs font-medium">分配给 Agent（默认安装到研伴）</p>
                  <div className="mt-1 flex flex-wrap gap-3">
                    <label className="flex items-center gap-1 text-xs">
                      <input type="checkbox" checked disabled aria-label="研伴" />
                      研伴
                      <span className="text-muted-foreground">（技能库）</span>
                    </label>
                    {agents.map((agent) => {
                      const target = chooseAgentTarget(agent, projectId);
                      return (
                        <label
                          key={agent.provider}
                          className={`flex items-center gap-1 text-xs ${target ? "" : "text-muted-foreground"}`}
                        >
                          <input
                            type="checkbox"
                            disabled={!target}
                            checked={selectedAgents.has(agent.provider)}
                            onChange={(event) => {
                              const next = new Set(selectedAgents);
                              if (event.target.checked) next.add(agent.provider);
                              else next.delete(agent.provider);
                              setSelectedAgents(next);
                            }}
                          />
                          {agent.name}
                          {target ? "" : "（无可用目标）"}
                        </label>
                      );
                    })}
                  </div>
                </div>
                <div className="mt-5 flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      setPreview(null);
                      setMarketPending(null);
                      setPreviewLoading(false);
                    }}
                    disabled={busy}
                  >
                    取消
                  </Button>
                  <Button
                    type="button"
                    onClick={() => void install()}
                    disabled={
                      busy ||
                      preview.duplicate ||
                      (preview.nameConflictRecordId !== undefined && conflictPolicy === "keep")
                    }
                  >
                    {busy ? "安装中…" : preview.duplicate ? "已安装" : "确认安装"}
                  </Button>
                </div>
              </>
            ) : (
              <div className="flex min-h-44 flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
                <p role="alert">{error ?? "无法准备安装，请重试。"}</p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    if (marketPending !== null) void beginMarketInstall(marketPending);
                  }}
                >
                  重试
                </Button>
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
