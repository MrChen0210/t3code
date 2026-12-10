/* oxlint-disable t3code/no-untranslated-copy -- local Chinese skills library copy */
import type {
  EnvironmentId,
  ProjectId,
  ServerProviderSkill,
  ServerSettings,
  SkillDeploymentRecord,
  SkillLibraryRecord,
  SkillMarketItem,
  SkillMarketResult,
  ThreadId,
  ThreadToolOverrides,
} from "@t3tools/contracts";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import {
  ArrowLeftIcon,
  CheckSquareIcon,
  ChevronDownIcon,
  DownloadIcon,
  LayersIcon,
  LoaderCircleIcon,
  PackageIcon,
  PlusIcon,
  SearchIcon,
  StarIcon,
  SquarePenIcon,
  UploadIcon,
  UsersIcon,
  Wand2Icon,
} from "lucide-react";
import { useDeferredValue, useEffect, useState } from "react";

import { serverEnvironment } from "../../state/server";
import {
  skillDeploymentRecordsQuery,
  skillDeploymentTargetsQuery,
} from "../../state/skillDeployment";
import { skillLibraryQuery, skillMarketList } from "../../state/skillLibrary";
import { useAtomCommand } from "../../state/use-atom-command";
import { buildSkillsManagerAgents } from "../chat/skillsManagerLogic";
import { applyThreadToolOverrides, isSkillDisabled } from "@t3tools/shared/agentTools";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { useThreadToolOverrides } from "../chat/useThreadToolOverrides";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { Switch } from "../ui/switch";
import { ManagementSectionHeader } from "./ManagementPage";
import { SkillCreateDialog, SkillUploadDialog } from "./SkillCreateDialog";
import { SkillInstallDialog, type SkillInstallTarget } from "./SkillInstallDialog";

type SkillMarketTab = "recommended" | "skillhub" | "bundles";
type SkillSort = "comprehensive" | "usage" | "installs" | "latest";

const MARKET_TABS: ReadonlyArray<{ readonly id: SkillMarketTab; readonly label: string }> = [
  { id: "recommended", label: "推荐" },
  { id: "skillhub", label: "SkillHub" },
  { id: "bundles", label: "套件" },
];

const SORT_OPTIONS: ReadonlyArray<{ readonly id: SkillSort; readonly label: string }> = [
  { id: "comprehensive", label: "综合" },
  { id: "usage", label: "使用量" },
  { id: "installs", label: "安装量" },
  { id: "latest", label: "最新" },
];

function formatCount(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return String(value);
}

function skillInitials(name: string): string {
  return name.trim().slice(0, 2).toUpperCase() || "SK";
}

function sourceLabel(record: SkillLibraryRecord): string {
  if (record.sourceType === "market") return record.sourceLabel ?? "skills.sh";
  if (record.sourceType === "git") return "Git";
  if (record.sourceType === "local-zip") return "本地 ZIP";
  if (record.sourceType === "created") return "研伴创建";
  if (record.sourceType === "agent-scan") {
    return record.sourceLabel ?? record.sourceAgentLabel ?? "Agent 扫描";
  }
  return "本地文件夹";
}

function skillSortValue(item: SkillMarketItem, sort: SkillSort): number {
  if (sort === "installs") return item.installs;
  if (sort === "latest") return item.weeklyInstalls?.at(-1) ?? item.installs;
  return 0;
}

function SkillAvatar({
  name,
  className = "size-10",
}: {
  readonly name: string;
  readonly className?: string;
}) {
  const tones = [
    "from-sky-500/18 to-cyan-400/6 text-sky-700 dark:text-sky-300",
    "from-violet-500/18 to-fuchsia-400/6 text-violet-700 dark:text-violet-300",
    "from-amber-500/18 to-orange-400/6 text-amber-700 dark:text-amber-300",
    "from-emerald-500/18 to-teal-400/6 text-emerald-700 dark:text-emerald-300",
  ] as const;
  let hash = 0;
  for (const character of name) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  return (
    <span
      className={`flex shrink-0 items-center justify-center rounded-xl bg-linear-to-br text-xs font-semibold ring-1 ring-black/5 ring-inset dark:ring-white/10 ${tones[hash % tones.length]} ${className}`}
    >
      {skillInitials(name)}
    </span>
  );
}
export function SkillsLibraryPage({
  environmentId,
  projectId,
  skills: _skills,
  threadId,
  threadOverrides,
  onSetThreadToolOverrides,
  draftMode = false,
  pickFolder,
  pickSkillArchive,
  onSkillsChanged,
  onManageAgentSkills,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly skills: ReadonlyArray<ServerProviderSkill>;
  readonly threadId?: ThreadId | null | undefined;
  readonly threadOverrides?: ThreadToolOverrides | undefined;
  readonly onSetThreadToolOverrides?: ((next: ThreadToolOverrides) => Promise<boolean>) | undefined;
  readonly draftMode?: boolean | undefined;
  readonly pickFolder?: (() => Promise<string | null>) | undefined;
  readonly pickSkillArchive?: (() => Promise<string | null>) | undefined;
  readonly onSkillsChanged?: (() => void) | undefined;
  readonly onManageAgentSkills?: (() => void) | undefined;
}) {
  const [view, setView] = useState<"market" | "installed">("market");
  const [marketTab, setMarketTab] = useState<SkillMarketTab>("recommended");
  const [sort, setSort] = useState<SkillSort>("comprehensive");
  const [category, setCategory] = useState("all");
  const [query, setQuery] = useState("");
  const [installedQuery, setInstalledQuery] = useState("");
  const [market, setMarket] = useState<SkillMarketResult | null>(null);
  const [marketLimit, setMarketLimit] = useState(24);
  const [featuredItems, setFeaturedItems] = useState<ReadonlyArray<SkillMarketItem>>([]);
  const [marketLoading, setMarketLoading] = useState(false);
  const [marketError, setMarketError] = useState<string | null>(null);
  const [installTarget, setInstallTarget] = useState<SkillInstallTarget | null>(null);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loadMarket = useAtomCommand(skillMarketList, { reportFailure: false });

  const libraryAtom = skillLibraryQuery({ environmentId, input: {} });
  const targetsAtom = skillDeploymentTargetsQuery({ environmentId, input: {} });
  const recordsAtom = skillDeploymentRecordsQuery({ environmentId, input: {} });
  const library = AsyncResult.getOrElse(useAtomValue(libraryAtom), () => null);
  const targets = AsyncResult.getOrElse(useAtomValue(targetsAtom), () => null)?.targets ?? [];
  const deployments = AsyncResult.getOrElse(useAtomValue(recordsAtom), () => null)?.records ?? [];
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId)) as
    | ServerSettings
    | undefined;
  const resolvedSettings = settings ?? DEFAULT_SERVER_SETTINGS;
  const projectSettings = resolveProjectSettings(resolvedSettings, projectId).settings;
  const effectiveDisabled = applyThreadToolOverrides(
    projectSettings,
    threadOverrides,
  ).disabledSkills;
  const overrideWriter = useThreadToolOverrides({
    threadId: threadId ?? null,
    threadOverrides,
    draftMode,
    onSetThreadToolOverrides,
  });
  const refreshLibrary = useAtomRefresh(libraryAtom);
  const refreshTargets = useAtomRefresh(targetsAtom);
  const refreshDeployments = useAtomRefresh(recordsAtom);
  const records = library?.records ?? [];
  const agents = buildSkillsManagerAgents(targets, deployments);

  const refreshAll = () => {
    refreshLibrary();
    refreshTargets();
    refreshDeployments();
    onSkillsChanged?.();
  };

  const loadMarketPage = async (tab: SkillMarketTab, nextQuery: string) => {
    setMarketLoading(true);
    setMarketError(null);
    const result = await loadMarket({
      environmentId,
      input: {
        tab: "all",
        ...(nextQuery.trim().length > 0 ? { query: nextQuery.trim() } : {}),
      },
    });
    setMarketLoading(false);
    if (result._tag === "Failure") {
      setMarketError("无法读取 SkillHub 市场，请检查网络后重试。");
      return;
    }
    if (!result.value.ok || !result.value.view) {
      setMarketError(result.value.error ?? "无法读取 SkillHub 市场。");
      return;
    }
    setMarket(result.value);
    if (tab !== "bundles" && nextQuery.trim().length === 0) {
      setFeaturedItems(
        [...result.value.view.items].sort((a, b) => b.installs - a.installs).slice(0, 6),
      );
    }
  };

  /* oxlint-disable t3code/no-unreasoned-state-sync, react/exhaustive-effect-dependencies, react/set-state-in-effect -- one-shot public SkillHub load when the page opens */
  useEffect(() => {
    void loadMarketPage("recommended", "");
  }, [environmentId]);
  /* oxlint-enable t3code/no-unreasoned-state-sync, react/exhaustive-effect-dependencies, react/set-state-in-effect */

  const marketSources = [...new Set((market?.view?.items ?? []).map((item) => item.source))].sort();

  const categories = (() => {
    const tags = new Set<string>();
    for (const record of records) {
      for (const tag of record.tags) {
        if (tag.trim().length > 0) tags.add(tag.trim());
      }
    }
    return [...tags].sort((left, right) => left.localeCompare(right));
  })();

  const installedCards = records.map((record) => {
    const assignedAgents = new Set(
      deployments
        .filter((deployment: SkillDeploymentRecord) => deployment.libraryRecordId === record.id)
        .map((deployment) => deployment.provider),
    );
    return { record, assignedAgents };
  });

  const deferredQuery = useDeferredValue(query);
  const deferredInstalledQuery = useDeferredValue(installedQuery);
  const normalizedInstalledQuery = deferredInstalledQuery.trim().toLowerCase();
  const visibleInstalled = installedCards.filter(({ record }) => {
    if (category !== "all" && !record.tags.includes(category)) return false;
    if (normalizedInstalledQuery.length === 0) return true;
    return `${record.name} ${record.description} ${record.tags.join(" ")}`
      .toLowerCase()
      .includes(normalizedInstalledQuery);
  });

  const marketItems = (() => {
    if (market?.view === undefined || marketTab === "bundles") return [];
    const items =
      marketTab === "recommended"
        ? market.view.items.filter((item) => item.isOfficial === true)
        : market.view.items;
    const source = items.length > 0 || marketTab !== "recommended" ? items : market.view.items;
    const normalized = deferredQuery.trim().toLowerCase();
    const filtered = source.filter((item) => {
      if (category !== "all" && item.source !== category) return false;
      if (normalized.length === 0) return true;
      return `${item.name} ${item.source} ${item.skillId}`.toLowerCase().includes(normalized);
    });
    return [...filtered].sort((left, right) => {
      const leftValue = skillSortValue(left, sort);
      const rightValue = skillSortValue(right, sort);
      return rightValue - leftValue;
    });
  })();
  const visibleMarketItems = marketItems.slice(0, marketLimit);

  const toggleSkill = async (record: SkillLibraryRecord, enabled: boolean) => {
    setError(null);
    const settingsEnabled = !isSkillDisabled(projectSettings.disabledSkills, record.name);
    const saved = await overrideWriter.setOne("skills", record.name, enabled, settingsEnabled);
    if (!saved) setError("技能开关保存失败，请重试。");
  };

  const toggleSelected = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  };

  const bulkSetEnabled = async (enabled: boolean) => {
    setError(null);
    setNotice(null);
    const selectedRecords = records.filter((record) => selectedIds.has(record.id));
    const saved = await overrideWriter.setMany(
      "skills",
      selectedRecords.map((record) => ({
        name: record.name,
        on: enabled,
        settingsEnabled: !isSkillDisabled(projectSettings.disabledSkills, record.name),
      })),
    );
    if (!saved) {
      setError("批量操作保存失败，请重试。");
      return;
    }
    setNotice(`${enabled ? "已启用" : "已停用"} ${selectedRecords.length} 个技能。`);
    setSelectedIds(new Set());
  };

  const beginInstall = (item: SkillMarketItem) => {
    setInstallTarget({
      key: `${item.source}/${item.skillId}`,
      source: { kind: "market", source: item.source, skillId: item.skillId, name: item.name },
      title: item.name,
      item,
    });
  };

  const switchView = (next: "market" | "installed") => {
    setView(next);
    setError(null);
    setNotice(null);
    setCategory("all");
    if (next === "market") {
      setBatchMode(false);
      setSelectedIds(new Set());
    }
  };
  const marketHeaderActions = (
    <>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        onClick={() => onManageAgentSkills?.()}
        disabled={onManageAgentSkills === undefined}
      >
        <UsersIcon />
        管理其他 Agent 技能
      </Button>
      <Button type="button" variant="outline" size="sm" onClick={() => switchView("installed")}>
        <PackageIcon />
        已安装 {records.length}
      </Button>
      <Menu>
        <MenuTrigger render={<Button type="button" size="sm" />}>
          <PlusIcon />
          添加技能
          <ChevronDownIcon />
        </MenuTrigger>
        <MenuPopup align="end" width="content">
          <MenuItem onClick={() => setMarketTab("skillhub")}>
            <SearchIcon />
            查找技能
          </MenuItem>
          <MenuItem onClick={() => setUploadOpen(true)}>
            <UploadIcon />
            上传技能
          </MenuItem>
          <MenuItem onClick={() => setCreateOpen(true)}>
            <SquarePenIcon />
            创建技能
          </MenuItem>
        </MenuPopup>
      </Menu>
    </>
  );

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      {view === "market" ? (
        <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-4 py-4 sm:px-5">
          <ManagementSectionHeader
            title="技能市场"
            description="浏览 SkillHub 公开技能，安装到研伴技能库后按 Agent 分配。"
            actions={marketHeaderActions}
          />

          {featuredItems.length > 0 && marketTab !== "bundles" ? (
            <section className="space-y-2">
              <div className="flex items-center gap-2">
                <StarIcon className="size-4 text-warning-foreground" />
                <h3 className="text-sm font-semibold">精选技能</h3>
                <span className="text-2xs text-muted-foreground">按真实安装量排序</span>
              </div>
              <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                {featuredItems.slice(0, 3).map((item) => (
                  <article
                    key={`featured-${item.id}`}
                    className="flex items-start gap-3 rounded-xl border border-border/70 bg-linear-to-br from-primary/6 to-transparent p-3.5"
                  >
                    <SkillAvatar name={item.name} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <p className="truncate text-sm font-semibold">{item.name}</p>
                        {item.isOfficial ? (
                          <Badge variant="warning" size="sm">
                            官方
                          </Badge>
                        ) : null}
                      </div>
                      <p className="truncate text-2xs text-muted-foreground">@{item.source}</p>
                      <p className="mt-1 text-2xs text-muted-foreground">
                        安装量 {formatCount(item.installs)} · 使用量暂无
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="xs"
                      variant="outline"
                      disabled={!item.installable}
                      onClick={() => beginInstall(item)}
                    >
                      添加
                    </Button>
                  </article>
                ))}
              </div>
            </section>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-0.5 rounded-lg bg-muted/70 p-0.5">
              {MARKET_TABS.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  aria-pressed={marketTab === entry.id}
                  className={`h-7 rounded-md px-3 text-xs font-medium transition-colors ${
                    marketTab === entry.id
                      ? "bg-background text-foreground shadow-xs"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                  onClick={() => setMarketTab(entry.id)}
                >
                  {entry.label}
                </button>
              ))}
            </div>
            <label className="relative min-w-48 flex-1">
              <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                className="h-8 w-full rounded-lg border border-input bg-background pl-8 pr-3 text-sm outline-none transition-shadow focus:ring-2 focus:ring-ring focus:ring-inset"
                placeholder="搜索技能"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void loadMarketPage(marketTab, query);
                }}
              />
            </label>
            <label className="relative">
              <DownloadIcon className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <select
                aria-label="技能排序"
                className="h-8 appearance-none rounded-lg border border-input bg-background pl-7 pr-7 text-xs outline-none focus:ring-2 focus:ring-ring focus:ring-inset"
                value={sort}
                onChange={(event) => setSort(event.target.value as SkillSort)}
              >
                {SORT_OPTIONS.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
            <select
              aria-label="技能分类筛选"
              className="h-8 rounded-lg border border-input bg-background px-2.5 text-xs outline-none focus:ring-2 focus:ring-ring focus:ring-inset"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
            >
              <option value="all">全部分类</option>
              {marketSources.map((source) => (
                <option key={source} value={source}>
                  {source}
                </option>
              ))}
            </select>
          </div>

          {sort === "usage" ? (
            <p className="rounded-lg border border-border/60 bg-muted/25 px-3 py-2 text-2xs text-muted-foreground">
              技能市场暂未提供使用量数据；此排序保持综合顺序，不使用虚假数字。
            </p>
          ) : null}
          {marketError !== null ? (
            <div className="flex items-center gap-2 rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-xs text-destructive">
              <span className="flex-1">{marketError}</span>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => void loadMarketPage(marketTab, query)}
              >
                重试
              </Button>
            </div>
          ) : null}
          {marketLoading ? (
            <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground">
              <LoaderCircleIcon className="size-4 animate-spin" />
              正在读取 SkillHub…
            </div>
          ) : null}

          {!marketLoading && marketTab === "bundles" ? (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border/80 px-6 py-16 text-center">
              <LayersIcon className="size-8 text-muted-foreground/50" />
              <p className="text-sm font-medium">套件市场暂未接入</p>
              <p className="max-w-md text-xs leading-5 text-muted-foreground">
                当前没有可用的真实套件数据；接入后会在这里展示可一键安装的技能组合。
              </p>
            </div>
          ) : null}

          {!marketLoading && marketTab !== "bundles" ? (
            marketItems.length === 0 ? (
              <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border/80 px-6 py-16 text-center">
                <Wand2Icon className="size-8 text-muted-foreground/50" />
                <p className="text-sm font-medium">没有匹配的技能</p>
                <p className="text-xs text-muted-foreground">
                  {query.trim().length > 0
                    ? "请尝试其他关键词或按回车搜索 SkillHub。"
                    : "SkillHub 暂未返回技能数据。"}
                </p>
              </div>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {visibleMarketItems.map((item) => (
                  <article
                    key={item.id}
                    className="flex min-h-44 flex-col rounded-xl border border-border/70 bg-card p-4 transition-[border-color,box-shadow] hover:border-border hover:shadow-sm"
                  >
                    <div className="flex items-start gap-3">
                      <SkillAvatar name={item.name} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <h3 className="truncate text-sm font-semibold">{item.name}</h3>
                          {item.isOfficial ? (
                            <Badge variant="warning" size="sm">
                              官方
                            </Badge>
                          ) : null}
                        </div>
                        <p className="truncate text-2xs text-muted-foreground">@{item.source}</p>
                      </div>
                      <Badge variant="outline" size="sm">
                        {item.installable ? "可安装" : "暂不支持"}
                      </Badge>
                    </div>
                    <p className="mt-3 line-clamp-2 min-h-9 text-xs leading-4.5 text-muted-foreground">
                      {`来自 @${item.source} 的 SkillHub 公开技能；安装前会读取 SKILL.md 并展示简介。`}
                    </p>
                    <div className="mt-auto flex items-center justify-between gap-2 border-t border-border/60 pt-3">
                      <div className="text-2xs text-muted-foreground">
                        <span>使用量暂无</span>
                        <span className="mx-1">·</span>
                        <span>安装量 {formatCount(item.installs)}</span>
                      </div>
                      <Button
                        type="button"
                        size="xs"
                        variant={item.installable ? "default" : "outline"}
                        disabled={!item.installable}
                        title={
                          item.installable
                            ? undefined
                            : "该技能来源不是 GitHub 仓库，当前无法自动安装"
                        }
                        onClick={() => beginInstall(item)}
                      >
                        {item.installable ? "添加" : "暂不支持"}
                      </Button>
                    </div>
                  </article>
                ))}
              </div>
            )
          ) : null}
          {!marketLoading &&
          marketTab !== "bundles" &&
          marketItems.length > visibleMarketItems.length ? (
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
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-4 sm:px-5">
          <ManagementSectionHeader
            title="已安装技能"
            description="管理研伴技能库中的技能开关，并批量启停。"
            actions={
              <>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => switchView("market")}
                >
                  <ArrowLeftIcon />
                  返回技能市场
                </Button>
                <Button
                  type="button"
                  variant={batchMode ? "secondary" : "outline"}
                  size="sm"
                  onClick={() => {
                    setBatchMode(!batchMode);
                    setSelectedIds(new Set());
                  }}
                >
                  <CheckSquareIcon />
                  批量管理
                </Button>
              </>
            }
          />
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative min-w-48 flex-1">
              <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                className="h-8 w-full rounded-lg border border-input bg-background pl-8 pr-3 text-sm outline-none transition-shadow focus:ring-2 focus:ring-ring focus:ring-inset"
                placeholder="搜索已安装技能"
                value={installedQuery}
                onChange={(event) => setInstalledQuery(event.target.value)}
              />
            </label>
            <span className="text-2xs text-muted-foreground">
              共 {records.length} 个 · 已启用{" "}
              {records.filter((record) => !isSkillDisabled(effectiveDisabled, record.name)).length}{" "}
              个
            </span>
            <select
              aria-label="已安装技能分类筛选"
              className="h-8 rounded-lg border border-input bg-background px-2.5 text-xs outline-none focus:ring-2 focus:ring-ring focus:ring-inset"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
            >
              <option value="all">全部分类</option>
              {categories.map((tag) => (
                <option key={tag} value={tag}>
                  {tag}
                </option>
              ))}
            </select>
          </div>

          {batchMode ? (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border/60 bg-muted/25 px-3 py-2 text-xs">
              <span>已选择 {selectedIds.size} 个</span>
              <Button
                type="button"
                size="xs"
                variant="ghost"
                onClick={() =>
                  setSelectedIds(
                    selectedIds.size === visibleInstalled.length
                      ? new Set()
                      : new Set(visibleInstalled.map(({ record }) => record.id)),
                  )
                }
              >
                {selectedIds.size === visibleInstalled.length ? "取消全选" : "全选"}
              </Button>
              <div className="ml-auto flex gap-1">
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={selectedIds.size === 0}
                  onClick={() => void bulkSetEnabled(true)}
                >
                  批量启用
                </Button>
                <Button
                  type="button"
                  size="xs"
                  variant="outline"
                  disabled={selectedIds.size === 0}
                  onClick={() => void bulkSetEnabled(false)}
                >
                  批量停用
                </Button>
              </div>
            </div>
          ) : null}

          {error !== null ? (
            <div
              role="alert"
              className="rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-xs text-destructive"
            >
              {error}
            </div>
          ) : null}
          {notice !== null ? (
            <div className="rounded-lg border border-success/30 bg-success/8 px-3 py-2 text-xs text-success-foreground">
              {notice}
            </div>
          ) : null}

          {visibleInstalled.length === 0 ? (
            <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border/80 px-6 py-16 text-center">
              <PackageIcon className="size-8 text-muted-foreground/50" />
              <p className="text-sm font-medium">
                {records.length === 0 ? "还没有已安装技能" : "没有匹配的已安装技能"}
              </p>
              <p className="text-xs text-muted-foreground">
                {records.length === 0
                  ? "从技能市场添加第一个技能，或上传本地技能。"
                  : "请尝试其他关键词。"}
              </p>
            </div>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {visibleInstalled.map(({ record, assignedAgents }) => {
                const enabled = !isSkillDisabled(effectiveDisabled, record.name);
                return (
                  <article
                    key={record.id}
                    className="flex min-h-40 flex-col rounded-xl border border-border/70 bg-card p-4"
                  >
                    <div className="flex items-start gap-3">
                      {batchMode ? (
                        <input
                          type="checkbox"
                          className="mt-1.5"
                          checked={selectedIds.has(record.id)}
                          onChange={() => toggleSelected(record.id)}
                          aria-label={`选择 ${record.name}`}
                        />
                      ) : null}
                      <SkillAvatar name={record.name} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <h3 className="truncate text-sm font-semibold">{record.name}</h3>
                          <Badge variant="outline" size="sm">
                            {sourceLabel(record)}
                          </Badge>
                        </div>
                        <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                          {record.description}
                        </p>
                      </div>
                      <Switch
                        size="sm"
                        checked={enabled}
                        aria-label={`${record.name} 启停`}
                        onCheckedChange={(checked) => void toggleSkill(record, checked)}
                      />
                    </div>
                    <div className="mt-3 flex flex-wrap gap-1">
                      {record.tags.slice(0, 3).map((tag) => (
                        <Badge key={tag} variant="secondary" size="sm">
                          {tag}
                        </Badge>
                      ))}
                    </div>
                    <div className="mt-auto flex items-center justify-between gap-2 border-t border-border/60 pt-3 text-2xs text-muted-foreground">
                      <span>
                        {record.fileCount} 个文件 · 已分配 {assignedAgents.size} 个 Agent
                      </span>
                      <span>{enabled ? "已启用" : "已停用"}</span>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      <SkillUploadDialog
        open={uploadOpen}
        onOpenChange={setUploadOpen}
        pickFolder={pickFolder}
        pickSkillArchive={pickSkillArchive}
        onSourceReady={(source, title) => {
          setUploadOpen(false);
          setInstallTarget({ key: `upload:${title}:${Date.now()}`, source, title });
        }}
      />
      <SkillCreateDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        environmentId={environmentId}
        onCreated={() => {
          refreshAll();
          setView("installed");
          setNotice("技能已创建并加入研伴技能库。");
        }}
      />
      <SkillInstallDialog
        key={installTarget?.key ?? "closed"}
        open={installTarget !== null}
        onOpenChange={(next) => {
          if (!next) setInstallTarget(null);
        }}
        environmentId={environmentId}
        projectId={projectId}
        agents={agents}
        records={records}
        target={installTarget}
        onInstalled={() => {
          refreshAll();
          setNotice("技能安装完成。");
          setInstallTarget(null);
        }}
      />
    </div>
  );
}
