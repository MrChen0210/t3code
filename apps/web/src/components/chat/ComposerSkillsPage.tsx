/* oxlint-disable t3code/no-untranslated-copy -- local Chinese skills manager copy */
import type {
  EnvironmentId,
  ProjectId,
  ServerProviderSkill,
  ServerSettings,
  SkillExistingImportSelection,
  SkillExistingScanResult,
  SkillLibraryDetail,
  SkillUpdateCheckResult,
  ThreadId,
  ThreadToolOverrides,
} from "@t3tools/contracts";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { applyThreadToolOverrides, isSkillDisabled } from "@t3tools/shared/agentTools";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import {
  Globe2Icon,
  LayoutGridIcon,
  ListIcon,
  PlusIcon,
  RefreshCwIcon,
  SearchIcon,
  Trash2Icon,
  UsersIcon,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useAtomCommand } from "../../state/use-atom-command";
import { ProviderDriverKind } from "@t3tools/contracts";
import { serverEnvironment } from "../../state/server";
import {
  skillDeploy,
  skillDeploymentRecordsQuery,
  skillDeploymentTargetsQuery,
  skillLibraryCheckUpdates,
  skillLibraryDelete,
  skillLibraryDetail,
  skillLibraryUpdateAll,
  skillUndeploy,
} from "../../state/skillDeployment";
import {
  skillLibraryImportExisting,
  skillLibraryQuery,
  skillLibraryScanExisting,
} from "../../state/skillLibrary";
import { SkillExistingImportDialog } from "./SkillExistingImportDialog";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Dialog, DialogFooter, DialogHeader, DialogPopup, DialogTitle } from "../ui/dialog";
import { Switch } from "../ui/switch";
import { SkillsInstallPage } from "./SkillsInstallPage";
import {
  buildSkillsManagerAgents,
  buildSkillsManagerCards,
  cardsForScope,
  chooseAgentTarget,
  isSkillGloballyEnabled,
  skillStatusLabel,
  withGlobalSkillEnabled,
  type SkillsManagerAgent,
  type SkillsManagerCard,
} from "./skillsManagerLogic";

interface ComposerSkillsPageProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly threadId: ThreadId | null;
  readonly threadOverrides: ThreadToolOverrides | undefined;
  readonly onSetThreadToolOverrides: ((next: ThreadToolOverrides) => Promise<boolean>) | undefined;
  readonly skills: ReadonlyArray<ServerProviderSkill>;
  readonly pickFolder?: (() => Promise<string | null>) | undefined;
  readonly pickSkillArchive?: (() => Promise<string | null>) | undefined;
  readonly onSkillsChanged?: (() => void) | undefined;
  readonly initialAgent?: string | null | undefined;
}

type ConfirmAction =
  | {
      readonly kind: "remove-agent";
      readonly card: SkillsManagerCard;
      readonly agent: SkillsManagerAgent;
    }
  | { readonly kind: "delete-library"; readonly card: SkillsManagerCard };

function AgentIcon({
  agent,
  className,
}: {
  readonly agent: SkillsManagerAgent;
  readonly className?: string;
}) {
  return (
    <ProviderInstanceIcon
      driverKind={ProviderDriverKind.make(agent.driverKind)}
      displayName={agent.name}
      instanceId={agent.instanceId}
      size="compact"
      className={className ?? ""}
    />
  );
}

function countSynced(cards: ReadonlyArray<SkillsManagerCard>): number {
  return cards.filter((card) =>
    Object.values(card.deployments).some((deployment) => deployment?.status === "synced"),
  ).length;
}

export function ComposerSkillsPage({
  open,
  onOpenChange,
  environmentId,
  projectId,
  threadId,
  threadOverrides,
  onSetThreadToolOverrides: _onSetThreadToolOverrides,
  skills,
  pickFolder,
  pickSkillArchive,
  onSkillsChanged,
  initialAgent,
}: ComposerSkillsPageProps) {
  const [view, setView] = useState<"library" | "install">("library");
  const [selectedAgent, setSelectedAgent] = useState<string | null>(initialAgent ?? null);
  const [query, setQuery] = useState("");
  const [layout, setLayout] = useState<"grid" | "list">("grid");
  const [multiSelect, setMultiSelect] = useState(false);
  const [selectedKeys, setSelectedKeys] = useState<ReadonlySet<string>>(new Set());
  const [expandedAgents, setExpandedAgents] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [existingScan, setExistingScan] = useState<SkillExistingScanResult | null>(null);
  const [existingScanBusy, setExistingScanBusy] = useState(false);
  const [existingImportBusy, setExistingImportBusy] = useState(false);
  const [existingDialogOpen, setExistingDialogOpen] = useState(false);
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detail, setDetail] = useState<SkillLibraryDetail | null>(null);
  const [updateResult, setUpdateResult] = useState<SkillUpdateCheckResult | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId)) as
    | ServerSettings
    | undefined;
  const resolved = settings ?? DEFAULT_SERVER_SETTINGS;
  const projectSettings = resolveProjectSettings(resolved, projectId).settings;
  const effectiveDisabled = applyThreadToolOverrides(
    projectSettings,
    threadOverrides,
  ).disabledSkills;
  const libraryAtom = skillLibraryQuery({ environmentId, input: {} });
  const targetsAtom = skillDeploymentTargetsQuery({ environmentId, input: {} });
  const recordsAtom = skillDeploymentRecordsQuery({ environmentId, input: {} });
  const library = AsyncResult.getOrElse(useAtomValue(libraryAtom), () => null);
  const targets = AsyncResult.getOrElse(useAtomValue(targetsAtom), () => null)?.targets ?? [];
  const deployments = AsyncResult.getOrElse(useAtomValue(recordsAtom), () => null)?.records ?? [];
  const refreshLibrary = useAtomRefresh(libraryAtom);
  const refreshTargets = useAtomRefresh(targetsAtom);
  const refreshDeployments = useAtomRefresh(recordsAtom);
  const loadDetail = useAtomCommand(skillLibraryDetail, { reportFailure: false });
  const deleteLibrary = useAtomCommand(skillLibraryDelete, { reportFailure: false });
  const deploySkill = useAtomCommand(skillDeploy, { reportFailure: false });
  const undeploySkill = useAtomCommand(skillUndeploy, { reportFailure: false });
  const checkUpdates = useAtomCommand(skillLibraryCheckUpdates, { reportFailure: false });
  const updateAll = useAtomCommand(skillLibraryUpdateAll, { reportFailure: false });
  const saveSettings = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const scanExistingCommand = useAtomCommand(skillLibraryScanExisting, { reportFailure: false });
  const importExistingCommand = useAtomCommand(skillLibraryImportExisting, {
    reportFailure: false,
  });
  const records = library?.records ?? [];
  const agents = buildSkillsManagerAgents(targets, deployments);
  const cards = buildSkillsManagerCards({ records, skills, deployments });
  const scopeCards = cardsForScope(cards, selectedAgent);
  const sessionAvailableFor = (card: SkillsManagerCard) => {
    const deployed =
      selectedAgent !== null
        ? card.deployments[selectedAgent] !== undefined
        : Object.keys(card.deployments).length > 0;
    return (card.skill !== undefined || deployed) && !isSkillDisabled(effectiveDisabled, card.name);
  };
  const sessionEnabledCount = scopeCards.filter(sessionAvailableFor).length;
  const sessionDisabledCount = scopeCards.filter(
    (card) => !sessionAvailableFor(card) && (card.skill !== undefined || card.record !== undefined),
  ).length;
  const selectedAgentInfo =
    selectedAgent === null
      ? null
      : (agents.find((agent) => agent.provider === selectedAgent) ?? null);
  const normalized = query.trim().toLowerCase();
  const visible = scopeCards.filter((card) =>
    normalized.length === 0
      ? true
      : `${card.name} ${card.description} ${card.sourceLabel} ${card.tags.join(" ")}`
          .toLowerCase()
          .includes(normalized),
  );
  const managedCount = visible.filter((card) => !card.unmanaged).length;
  const syncedCount = countSynced(visible);
  const selectedVisibleCount = visible.filter((card) => selectedKeys.has(card.key)).length;

  const refreshAll = () => {
    refreshLibrary();
    refreshTargets();
    refreshDeployments();
    onSkillsChanged?.();
  };

  const refreshAfterChange = () => {
    refreshLibrary();
    refreshDeployments();
    onSkillsChanged?.();
  };

  const runExistingScan = async () => {
    setExistingScanBusy(true);
    const result = await scanExistingCommand({ environmentId, input: {} });
    setExistingScanBusy(false);
    if (result?._tag === "Success") setExistingScan(result.value);
    else setError("扫描本机已有技能失败，请重试。");
  };

  // Opening the manager scans real provider homes; the page stays usable when a root is empty.
  // oxlint-disable t3code/no-unreasoned-state-sync react/set-state-in-effect react/exhaustive-effect-dependencies -- opening the dialog starts an external server-side scan
  useEffect(() => {
    if (!open) return;
    void runExistingScan();
    // The scan is deliberately tied to opening the page and the environment.
  }, [open, environmentId]);
  // oxlint-enable t3code/no-unreasoned-state-sync react/set-state-in-effect react/exhaustive-effect-dependencies

  const runImportExisting = async (
    selections: ReadonlyArray<SkillExistingImportSelection>,
  ): Promise<boolean> => {
    setExistingImportBusy(true);
    setError(null);
    const result = await importExistingCommand({
      environmentId,
      input: { selections },
    });
    setExistingImportBusy(false);
    if (result?._tag !== "Success") {
      setError("导入本机已有技能失败，请重试。");
      return false;
    }
    const value = result.value;
    setNotice(
      "导入结果：新增 " +
        value.imported +
        " · 补充分配 " +
        value.assigned +
        " · 已在库 " +
        value.duplicates +
        " · 跳过 " +
        value.skipped +
        " · 失败 " +
        value.failed,
    );
    if (!value.ok) setError("部分技能导入或分配失败，请重新扫描查看详情。");
    refreshAfterChange();
    setExistingDialogOpen(false);
    void runExistingScan();
    return value.ok;
  };

  const existingSourceLabels = [
    ...new Set(
      (existingScan?.candidates ?? []).flatMap((candidate) =>
        candidate.sources.map((source) => source.label),
      ),
    ),
  ]
    .slice(0, 8)
    .join("、");

  const toggleGlobal = async (card: SkillsManagerCard, enabled: boolean) => {
    if (!card.record) return;
    setError(null);
    const next = withGlobalSkillEnabled(resolved.disabledSkills, card.name, enabled);
    const result = await saveSettings({
      environmentId,
      input: { patch: { disabledSkills: next } },
    });
    if (result._tag === "Failure") setError("全局技能开关保存失败");
    else refreshLibrary();
  };

  const agentDeployments = (card: SkillsManagerCard, agent: SkillsManagerAgent) =>
    deployments.filter(
      (deployment) =>
        card.record !== undefined &&
        deployment.libraryRecordId === card.record.id &&
        deployment.provider === agent.provider,
    );

  const toggleAgent = async (card: SkillsManagerCard, agent: SkillsManagerAgent) => {
    if (!card.record) return;
    setError(null);
    const existing = agentDeployments(card, agent);
    if (existing.length > 0) {
      for (const deployment of existing) {
        const result = await undeploySkill({
          environmentId,
          input: { deploymentId: deployment.id },
        });
        if (result._tag === "Failure" || !result.value.ok) {
          setError(
            result._tag === "Success"
              ? (result.value.error ?? "移除 Agent 分配失败")
              : "移除 Agent 分配失败",
          );
          return;
        }
      }
      refreshAfterChange();
      return;
    }
    const target = chooseAgentTarget(agent, projectId);
    if (!target) {
      setError(`${agent.name} 当前没有可用的技能部署目标`);
      return;
    }
    const result = await deploySkill({
      environmentId,
      input: { libraryRecordId: card.record.id, targetId: target.id },
    });
    if (result._tag === "Failure" || !result.value.ok) {
      setError(
        result._tag === "Success" ? (result.value.error ?? "分配 Agent 失败") : "分配 Agent 失败",
      );
      return;
    }
    refreshAfterChange();
  };

  const removeAgent = async (card: SkillsManagerCard, agent: SkillsManagerAgent) => {
    if (!card.record) return;
    setError(null);
    for (const deployment of agentDeployments(card, agent)) {
      const result = await undeploySkill({ environmentId, input: { deploymentId: deployment.id } });
      if (result._tag === "Failure" || !result.value.ok) {
        setError(result._tag === "Success" ? (result.value.error ?? "移除失败") : "移除失败");
        return;
      }
    }
    setConfirmAction(null);
    refreshAfterChange();
    setNotice(`已将「${card.name}」从 ${agent.name} 移除；技能库中的技能仍保留。`);
  };

  const removeSelected = async () => {
    if (selectedAgent === null) return;
    const agent = agents.find((candidate) => candidate.provider === selectedAgent);
    if (!agent) return;
    const chosen = visible.filter((card) => selectedKeys.has(card.key));
    for (const card of chosen) {
      if (!card.record) continue;
      for (const deployment of agentDeployments(card, agent)) {
        const result = await undeploySkill({
          environmentId,
          input: { deploymentId: deployment.id },
        });
        if (result._tag === "Failure" || !result.value.ok) {
          setError("批量移除失败，请逐项检查");
          return;
        }
      }
    }
    setSelectedKeys(new Set());
    refreshAfterChange();
    setNotice(`已从 ${agent.name} 移除 ${chosen.length} 个技能分配`);
  };

  const deleteCentral = async (card: SkillsManagerCard) => {
    if (!card.record) return;
    setError(null);
    const result = await deleteLibrary({ environmentId, input: { id: card.record.id } });
    if (result._tag === "Failure" || !result.value.ok) {
      setError(result._tag === "Success" ? (result.value.error ?? "删除失败") : "删除失败");
      return;
    }
    setConfirmAction(null);
    refreshAfterChange();
    setNotice(`已删除技能库记录「${card.name}」；原始导入源未删除。`);
  };

  const openDetail = async (card: SkillsManagerCard) => {
    if (!card.record) return;
    setError(null);
    const result = await loadDetail({ environmentId, input: { id: card.record.id } });
    if (result._tag === "Failure") setError("详情加载失败");
    else if (!result.value.ok || !result.value.detail)
      setError(result.value.error ?? "详情加载失败");
    else {
      setDetail(result.value.detail);
      setDetailOpen(true);
    }
  };

  const runCheckUpdates = async () => {
    setUpdateBusy(true);
    setError(null);
    const result = await checkUpdates({ environmentId, input: {} });
    setUpdateBusy(false);
    if (result._tag === "Failure" || !result.value.ok) {
      setError(result._tag === "Success" ? (result.value.error ?? "检查更新失败") : "检查更新失败");
      return;
    }
    setUpdateResult(result.value);
  };

  const runUpdateAll = async () => {
    setUpdateBusy(true);
    setError(null);
    setNotice(null);
    const result = await updateAll({ environmentId, input: {} });
    setUpdateBusy(false);
    if (result._tag === "Failure" || !result.value.ok) {
      setError(result._tag === "Success" ? (result.value.error ?? "全部更新失败") : "全部更新失败");
      return;
    }
    const updated = result.value.items.filter((item) => item.status === "updated").length;
    const failed = result.value.items.filter((item) => item.status === "failed").length;
    const skipped = result.value.items.filter((item) => item.status === "skipped").length;
    setNotice(`全部更新完成：已更新 ${updated} 个，已跳过 ${skipped} 个，失败 ${failed} 个。`);
    refreshAfterChange();
  };

  const toggleSelected = (key: string) => {
    const next = new Set(selectedKeys);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setSelectedKeys(next);
  };

  const cardStatus = (card: SkillsManagerCard) => {
    const statuses = Object.values(card.deployments).map((deployment) => deployment?.status);
    const hasConflict = statuses.some((status) => status === "conflict" || status === "missing");
    const assigned = Object.keys(card.deployments).length > 0;
    const globallyEnabled = card.unmanaged
      ? true
      : isSkillGloballyEnabled(resolved.disabledSkills, card.name);
    return skillStatusLabel({ globallyEnabled, assigned, unmanaged: card.unmanaged, hasConflict });
  };

  const statusDotClass = (card: SkillsManagerCard) => {
    if (card.unmanaged) return "bg-muted-foreground/40";
    const statuses = Object.values(card.deployments).map((deployment) => deployment?.status);
    if (statuses.some((status) => status === "conflict" || status === "missing"))
      return "bg-warning";
    if (!isSkillGloballyEnabled(resolved.disabledSkills, card.name))
      return "bg-muted-foreground/40";
    return Object.keys(card.deployments).length > 0 ? "bg-success" : "bg-info";
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="h-[min(54rem,92vh)] w-[min(88rem,calc(100vw-2rem))] max-w-none overflow-hidden">
        <DialogHeader>
          <DialogTitle>技能管理</DialogTitle>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {view === "install" ? (
            <SkillsInstallPage
              environmentId={environmentId}
              projectId={projectId}
              agents={agents}
              records={records}
              onBack={() => setView("library")}
              onInstalled={() => {
                refreshAll();
                setView("library");
              }}
              pickFolder={pickFolder}
              pickSkillArchive={pickSkillArchive}
            />
          ) : (
            <div className="flex min-h-0 flex-1 gap-3 overflow-hidden">
              <aside className="flex w-56 shrink-0 flex-col rounded-lg border border-border/60 bg-muted/20 p-2">
                <p className="px-2 py-1 text-xs font-medium text-muted-foreground">全局工作区</p>
                <button
                  type="button"
                  className={`mb-1 flex items-center gap-2 rounded-md px-2 py-2 text-left text-sm ${selectedAgent === null ? "bg-accent font-medium" : "hover:bg-accent/40"}`}
                  onClick={() => {
                    setSelectedAgent(null);
                    setSelectedKeys(new Set());
                  }}
                >
                  <Globe2Icon className="size-4" />
                  <span className="flex-1">全部 Agents</span>
                  <span className="text-2xs text-muted-foreground">{records.length}</span>
                </button>
                <p className="px-2 pb-1 pt-3 text-2xs font-medium uppercase tracking-wide text-muted-foreground/70">
                  Agents
                </p>
                {agents.map((agent) => (
                  <button
                    key={agent.provider}
                    type="button"
                    aria-label={`打开 ${agent.name} 的技能`}
                    className={`mb-1 flex items-center gap-2 rounded-md px-2 py-2 text-left text-sm ${selectedAgent === agent.provider ? "bg-accent font-medium" : "hover:bg-accent/40"}`}
                    onClick={() => {
                      setSelectedAgent(agent.provider);
                      setSelectedKeys(new Set());
                    }}
                  >
                    <AgentIcon agent={agent} className="size-4" />
                    <span className="flex-1">{agent.name}</span>
                    <span className="text-2xs text-muted-foreground">{agent.assignedCount}</span>
                  </button>
                ))}
                <div className="mt-auto rounded-md border border-border/60 bg-background/50 p-2 text-2xs text-muted-foreground">
                  当前支持 Claude、Antigravity，以及原生/Magpie Codex
                  系（ChatGPT/Codex、CodeArts、Codex、Antigravity Magpie、豆包工作 Magpie）。其他
                  Agent 未接入技能接缝，不会显示为可用。
                </div>
              </aside>

              <section className="flex min-w-0 flex-1 flex-col overflow-hidden">
                <div className="flex flex-wrap items-center gap-2 border-b border-border pb-2">
                  <div className="min-w-0">
                    <h2 className="flex items-center gap-2 text-base font-semibold">
                      {selectedAgentInfo ? (
                        <AgentIcon agent={selectedAgentInfo} className="size-5" />
                      ) : (
                        <UsersIcon className="size-5" />
                      )}
                      {selectedAgentInfo?.name ?? "全部 Agents"}
                      <Badge variant="secondary" size="sm">
                        {visible.length}
                      </Badge>
                    </h2>
                    <p className="mt-0.5 text-2xs text-muted-foreground">
                      {managedCount} 个受管理 · {syncedCount} 个已同步
                      {selectedAgent !== null ? ` · 仅显示该 Agent 已分配技能` : ""}
                    </p>
                  </div>
                  <div className="ml-auto flex flex-wrap items-center gap-1.5">
                    <div className="relative">
                      <SearchIcon className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                      <input
                        className="h-8 w-48 rounded-md border border-border bg-background pl-7 pr-2 text-xs"
                        placeholder={
                          selectedAgentInfo ? `搜索 ${selectedAgentInfo.name} Skills…` : "搜索技能…"
                        }
                        value={query}
                        onChange={(event) => setQuery(event.target.value)}
                      />
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label="刷新"
                      onClick={refreshAll}
                    >
                      <RefreshCwIcon className="size-4" />
                    </Button>
                    <Button
                      type="button"
                      variant={layout === "grid" ? "secondary" : "ghost"}
                      size="icon-sm"
                      aria-label="网格视图"
                      onClick={() => setLayout("grid")}
                    >
                      <LayoutGridIcon className="size-4" />
                    </Button>
                    <Button
                      type="button"
                      variant={layout === "list" ? "secondary" : "ghost"}
                      size="icon-sm"
                      aria-label="列表视图"
                      onClick={() => setLayout("list")}
                    >
                      <ListIcon className="size-4" />
                    </Button>
                    <Button
                      type="button"
                      variant={multiSelect ? "secondary" : "ghost"}
                      size="sm"
                      onClick={() => {
                        setMultiSelect(!multiSelect);
                        setSelectedKeys(new Set());
                      }}
                    >
                      多选
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => void runCheckUpdates()}
                      disabled={updateBusy}
                    >
                      检查更新
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => void runUpdateAll()}
                      disabled={updateBusy}
                    >
                      全部更新
                    </Button>
                    <Button type="button" size="sm" onClick={() => setView("install")}>
                      <PlusIcon className="size-4" /> 添加 Skill
                    </Button>
                  </div>
                </div>

                {existingScan !== null && existingScan.summary.candidates > 0 ? (
                  <div className="mx-1 mt-2 flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/30 px-2.5 py-2 text-xs">
                    <div className="min-w-0 flex-1">
                      <div className="font-medium">
                        本机发现 {existingScan.summary.candidates} 个已有技能
                      </div>
                      <div className="mt-0.5 text-muted-foreground">
                        可导入 {existingScan.summary.new} · 已在库 {existingScan.summary.duplicate}{" "}
                        · 同名冲突 {existingScan.summary.nameConflict} · 跳过{" "}
                        {existingScan.summary.skipped}
                        {existingSourceLabels.length > 0 ? ` · 来源：${existingSourceLabels}` : ""}
                      </div>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => setExistingDialogOpen(true)}
                      disabled={existingScanBusy}
                    >
                      预览并导入
                    </Button>
                  </div>
                ) : existingScanBusy ? (
                  <div className="mx-1 mt-2 rounded-md border border-border bg-muted/20 px-2.5 py-2 text-xs text-muted-foreground">
                    正在扫描本机已有技能…
                  </div>
                ) : null}

                <div className="mx-1 mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-border bg-muted/20 px-2.5 py-2 text-xs text-muted-foreground">
                  <span>已导入 {records.length} 项</span>
                  <span>
                    {threadId === null ? "新会话" : "当前会话"}可用 {sessionEnabledCount} 项
                  </span>
                  <span>本会话停用或未分配 {sessionDisabledCount} 项</span>
                </div>
                {multiSelect && selectedAgent !== null ? (
                  <div className="flex items-center gap-2 border-b border-border bg-muted/20 px-1 py-1.5 text-xs">
                    已选择 {selectedVisibleCount} 个
                    <Button
                      type="button"
                      size="xs"
                      variant="destructive"
                      disabled={selectedVisibleCount === 0}
                      onClick={() => void removeSelected()}
                    >
                      从当前 Agent 移除所选
                    </Button>
                  </div>
                ) : null}
                {updateResult !== null ? (
                  <div className="flex flex-wrap items-center gap-2 border-b border-border bg-muted/20 px-1 py-1.5 text-xs">
                    <span>
                      检查结果：可更新 {updateResult.summary.updateAvailable} · 最新{" "}
                      {updateResult.summary.upToDate} · 本地已修改{" "}
                      {updateResult.summary.localModified} · 无上游{" "}
                      {updateResult.summary.noUpstream} · 失败 {updateResult.summary.failed}
                    </span>
                    <button
                      type="button"
                      className="text-muted-foreground underline"
                      onClick={() => setUpdateResult(null)}
                    >
                      关闭
                    </button>
                  </div>
                ) : null}
                {error !== null ? (
                  <div className="mx-1 mt-2 rounded border border-destructive/30 bg-destructive/10 px-2 py-1 text-xs text-destructive">
                    {error}
                  </div>
                ) : null}
                {notice !== null ? (
                  <div className="mx-1 mt-2 rounded border border-success/30 bg-success/10 px-2 py-1 text-xs text-success-foreground">
                    {notice}
                  </div>
                ) : null}

                <div
                  className={`min-h-0 flex-1 overflow-y-auto p-1 pt-2 ${layout === "grid" ? "grid content-start gap-3 sm:grid-cols-2 xl:grid-cols-3" : "space-y-2"}`}
                >
                  {visible.length === 0 ? (
                    <div className="col-span-full py-16 text-center text-sm text-muted-foreground">
                      {selectedAgentInfo
                        ? `${selectedAgentInfo.name} 还没有分配任何技能`
                        : records.length === 0
                          ? existingScanBusy
                            ? "正在扫描本机已有技能…"
                            : existingScan !== null && existingScan.summary.candidates > 0
                              ? `技能库为空；本机发现 ${existingScan.summary.candidates} 个已有技能，点击“预览并导入”`
                              : "技能库为空，未发现可导入的本机技能；可点击“添加 Skill”安装第一个技能"
                          : "没有匹配的技能"}
                    </div>
                  ) : null}
                  {visible.map((card) => {
                    const globallyEnabled =
                      card.unmanaged || isSkillGloballyEnabled(resolved.disabledSkills, card.name);
                    const shownAgents = expandedAgents.has(card.key) ? agents : agents.slice(0, 4);
                    return (
                      <article
                        key={card.key}
                        className={`relative flex flex-col rounded-lg border border-border bg-card p-3 ${layout === "list" ? "min-h-0" : "min-h-44"}`}
                      >
                        <div className="flex items-start gap-2">
                          {multiSelect ? (
                            <input
                              type="checkbox"
                              className="mt-1"
                              checked={selectedKeys.has(card.key)}
                              onChange={() => toggleSelected(card.key)}
                              aria-label={`选择 ${card.name}`}
                            />
                          ) : null}
                          <span
                            className={`mt-1 size-2 shrink-0 rounded-full ${statusDotClass(card)}`}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <h3 className="truncate text-sm font-semibold">{card.name}</h3>
                              <span className="shrink-0 text-2xs text-muted-foreground">
                                {card.fileCount > 0 ? `${card.fileCount} 个文件` : "未统计"}
                              </span>
                            </div>
                            <p className="mt-1 line-clamp-2 min-h-8 text-xs text-muted-foreground">
                              {card.description}
                            </p>
                          </div>
                          <Switch
                            size="sm"
                            checked={globallyEnabled}
                            disabled={card.unmanaged}
                            aria-label={`${card.name} 全局开关`}
                            onCheckedChange={(checked) => void toggleGlobal(card, checked)}
                          />
                        </div>
                        <div className="mt-2 flex items-center gap-2">
                          <Badge variant="outline" size="sm">
                            {cardStatus(card)}
                          </Badge>
                          <Badge variant="outline" size="sm">
                            {card.record ? "已导入" : "未导入"}
                          </Badge>
                          <Badge
                            variant={sessionAvailableFor(card) ? "secondary" : "outline"}
                            size="sm"
                          >
                            {sessionAvailableFor(card) ? "当前会话可用" : "当前会话不可用"}
                          </Badge>
                          {card.tags.slice(0, 2).map((tag) => (
                            <Badge key={tag} variant="secondary" size="sm">
                              {tag}
                            </Badge>
                          ))}
                        </div>
                        <div className="mt-auto flex items-end justify-between gap-2 border-t border-border/60 pt-2">
                          <div className="min-w-0 text-2xs text-muted-foreground">
                            <span className="block truncate">{card.sourceLabel}</span>
                            <span className="text-warning-foreground">Preset · {card.preset}</span>
                          </div>
                          <div className="flex items-center gap-0.5">
                            {shownAgents.map((agent) => {
                              const assigned = card.deployments[agent.provider] !== undefined;
                              return (
                                <button
                                  key={agent.provider}
                                  type="button"
                                  className={`rounded p-0.5 transition-opacity ${assigned ? "opacity-100" : "opacity-35 grayscale"} ${card.unmanaged ? "cursor-not-allowed" : "hover:bg-accent"}`}
                                  aria-label={`${agent.name}：${assigned ? "已分配（点击移除）" : "未分配（点击分配）"}`}
                                  disabled={card.unmanaged}
                                  onClick={() => void toggleAgent(card, agent)}
                                >
                                  <AgentIcon agent={agent} className="size-4" />
                                </button>
                              );
                            })}
                            {agents.length > 4 && !expandedAgents.has(card.key) ? (
                              <button
                                type="button"
                                className="rounded bg-muted px-1 text-2xs"
                                onClick={() => {
                                  const next = new Set(expandedAgents);
                                  next.add(card.key);
                                  setExpandedAgents(next);
                                }}
                              >
                                +{agents.length - 4}
                              </button>
                            ) : null}
                          </div>
                        </div>
                        <div className="mt-2 flex items-center justify-end gap-1">
                          {card.record ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              onClick={() => void openDetail(card)}
                            >
                              查看
                            </Button>
                          ) : null}
                          {selectedAgent !== null && !card.unmanaged ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              aria-label="从这个 Agent 移除"
                              onClick={() => {
                                const agent = agents.find(
                                  (candidate) => candidate.provider === selectedAgent,
                                );
                                if (agent) setConfirmAction({ kind: "remove-agent", card, agent });
                              }}
                            >
                              <Trash2Icon className="size-3.5" />
                            </Button>
                          ) : null}
                          {selectedAgent === null && card.record ? (
                            <Button
                              type="button"
                              variant="ghost"
                              size="xs"
                              aria-label="删除技能库记录"
                              onClick={() => setConfirmAction({ kind: "delete-library", card })}
                            >
                              <Trash2Icon className="size-3.5" />
                            </Button>
                          ) : null}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            </div>
          )}
        </div>
        <SkillExistingImportDialog
          key={`existing-import-${existingDialogOpen ? "open" : "closed"}-${existingScan?.summary.candidates ?? 0}-${existingScan?.summary.new ?? 0}-${existingScan?.summary.nameConflict ?? 0}`}
          open={existingDialogOpen}
          onOpenChange={setExistingDialogOpen}
          scan={existingScan}
          busy={existingImportBusy}
          onImport={runImportExisting}
        />
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            关闭
          </Button>
        </DialogFooter>

        {confirmAction !== null ? (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4"
            role="dialog"
            aria-modal="true"
          >
            <div className="w-[min(30rem,92vw)] rounded-xl border border-border bg-popover p-5 shadow-xl">
              <h3 className="text-base font-semibold">
                {confirmAction.kind === "remove-agent"
                  ? "确认移除 Agent 分配"
                  : "确认删除技能库记录"}
              </h3>
              <p className="mt-2 text-sm text-muted-foreground">
                {confirmAction.kind === "remove-agent"
                  ? `确认让「${confirmAction.agent.name}」不能使用「${confirmAction.card.name}」？此操作只会让 ${confirmAction.agent.name} 不能使用此技能，不会删除技能库中的技能。`
                  : `确认删除「${confirmAction.card.name}」的中央库副本与记录？只删除技能库中的副本，不删除原始导入源；如果仍有 Agent 部署，会按现有规则阻止删除。`}
              </p>
              <div className="mt-4 flex justify-end gap-2">
                <Button type="button" variant="ghost" onClick={() => setConfirmAction(null)}>
                  取消
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  onClick={() => {
                    if (confirmAction.kind === "remove-agent")
                      void removeAgent(confirmAction.card, confirmAction.agent);
                    else void deleteCentral(confirmAction.card);
                  }}
                >
                  确认移除
                </Button>
              </div>
            </div>
          </div>
        ) : null}

        {detailOpen ? (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4"
            role="dialog"
            aria-modal="true"
          >
            <div className="max-h-[85vh] w-[min(44rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-border bg-popover p-5 shadow-xl">
              <h3 className="text-base font-semibold">{detail?.record.name ?? "技能详情"}</h3>
              <pre className="mt-3 max-h-[60vh] overflow-auto whitespace-pre-wrap rounded bg-muted/30 p-3 text-xs">
                {detail?.preview ?? ""}
                {detail?.previewTruncated ? "\n…（预览已截断）" : ""}
              </pre>
              <div className="mt-4 flex justify-end gap-2">
                <Button type="button" variant="ghost" onClick={() => setDetailOpen(false)}>
                  关闭
                </Button>
              </div>
            </div>
          </div>
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}
