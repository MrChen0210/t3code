/* oxlint-disable t3code/no-untranslated-copy -- local Chinese expert page copy */
import type { EnvironmentId, Expert, ExpertSelection, ExpertTeam } from "@t3tools/contracts";
import { composeExpertContext, expertRecommendationsFor } from "@t3tools/contracts";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  CopyIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useState } from "react";
import { useGT, T } from "gt-react";
import { useAtomCommand } from "../../state/use-atom-command";

import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import {
  expertCreateExpert,
  expertCreateTeam,
  expertDeleteExpert,
  expertDeleteTeam,
  expertUpdateExpert,
  expertUpdateTeam,
} from "../../state/experts";
import type { useExpertSelection } from "./useExpertSelection";

type Tab = "experts" | "teams" | "mine-experts" | "mine-teams";
type Sort = "recommended" | "hot" | "latest";

const TAB_LABELS: ReadonlyArray<{ id: Tab; label: string }> = [
  { id: "experts", label: "专家" },
  { id: "teams", label: "专家团" },
  { id: "mine-experts", label: "我的专家" },
  { id: "mine-teams", label: "我的专家团" },
];

const ICON_OPTIONS = ["agent", "system", "web", "stack", "review", "research"] as const;

function nowIso() {
  return new Date().toISOString();
}

function initialsFor(name: string) {
  return name.trim().slice(0, 2).toUpperCase() || "EX";
}

function emptyExpert(): Expert {
  const timestamp = nowIso();
  return {
    // @effect-diagnostics-next-line cryptoRandomUUID:off - local draft id.
    id: `custom.expert.${crypto.randomUUID()}`,
    name: "",
    initials: "EX",
    icon: "agent",
    description: "",
    category: "自定义",
    tags: [],
    instructions: "",
    source: "custom",
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

function emptyTeam(): ExpertTeam {
  const timestamp = nowIso();
  return {
    // @effect-diagnostics-next-line cryptoRandomUUID:off - local draft id.
    id: `custom.team.${crypto.randomUUID()}`,
    name: "",
    description: "",
    memberIds: [],
    source: "custom",
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

function sortItems<T extends { readonly createdAt: string; readonly id: string }>(
  items: ReadonlyArray<T>,
  sort: Sort,
  recentIds: ReadonlyArray<string>,
): T[] {
  if (sort === "latest") return [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const rank = new Map(recentIds.map((id, index) => [id, index]));
  return [...items].sort((a, b) => {
    const aRank = rank.get(a.id);
    const bRank = rank.get(b.id);
    if (aRank !== undefined || bRank !== undefined) {
      return (aRank ?? Number.MAX_SAFE_INTEGER) - (bRank ?? Number.MAX_SAFE_INTEGER);
    }
    return a.id.localeCompare(b.id);
  });
}

export function ComposerExpertsPage({
  open,
  onOpenChange,
  environmentId,
  taskId: _taskId,
  expertState,
  onApplyRecommendations,
  availableSkillNames = [],
  disabledSkillNames = [],
  availableConnectorNames = [],
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly environmentId: EnvironmentId;
  readonly taskId: string | null;
  readonly expertState: ReturnType<typeof useExpertSelection>;
  readonly onApplyRecommendations?:
    | ((selection: ExpertSelection) => Promise<string | null>)
    | undefined;
  readonly availableSkillNames?: ReadonlyArray<string> | undefined;
  readonly disabledSkillNames?: ReadonlyArray<string> | undefined;
  readonly availableConnectorNames?: ReadonlyArray<string> | undefined;
}) {
  const gt = useGT();
  const [applyNotice, setApplyNotice] = useState<string | null>(null);
  const availableSkillsLower = new Set(availableSkillNames.map((name) => name.toLowerCase()));
  const disabledSkillsLower = new Set(disabledSkillNames.map((name) => name.toLowerCase()));
  const availableConnectors = new Set(availableConnectorNames);
  const skillAvailabilityLabel = (name: string) =>
    disabledSkillsLower.has(name.toLowerCase())
      ? "（已停用）"
      : availableSkillsLower.has(name.toLowerCase())
        ? ""
        : "（未导入）";
  const [tab, setTab] = useState<Tab>("experts");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [sort, setSort] = useState<Sort>("recommended");
  const [draftSelection, setDraftSelection] = useState<ExpertSelection | null>(
    expertState.selection,
  );
  const [editingExpert, setEditingExpert] = useState<Expert | null>(null);
  const [editingTeam, setEditingTeam] = useState<ExpertTeam | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ kind: "expert" | "team"; id: string } | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const createExpert = useAtomCommand(expertCreateExpert, { reportFailure: false });
  const updateExpert = useAtomCommand(expertUpdateExpert, { reportFailure: false });
  const removeExpert = useAtomCommand(expertDeleteExpert, { reportFailure: false });
  const createTeam = useAtomCommand(expertCreateTeam, { reportFailure: false });
  const updateTeam = useAtomCommand(expertUpdateTeam, { reportFailure: false });
  const removeTeam = useAtomCommand(expertDeleteTeam, { reportFailure: false });
  const catalog = expertState.catalog;
  const experts = catalog?.experts ?? [];
  const teams = catalog?.teams ?? [];
  const recentIds = (catalog?.recent ?? []).map((entry) => entry.id);
  const categoryOptions = [...new Set(experts.map((expert) => expert.category))].sort();

  const conflictMessage = (() => {
    if (!draftSelection || !catalog) return null;
    const context = composeExpertContext({
      selection: draftSelection,
      experts: catalog.experts,
      teams: catalog.teams,
    });
    return context.conflicts.length > 0 ? "所选专家存在冲突，请调整专家选择后再发送。" : null;
  })();
  const draftRecommendations = expertRecommendationsFor({
    selection: draftSelection,
    experts,
    teams,
  });

  const filterItems = <T extends { readonly name: string; readonly id: string }>(
    items: ReadonlyArray<T>,
    getName: (item: T) => string,
    extra: (item: T) => string,
  ) => {
    const normalized = query.trim().toLowerCase();
    return items.filter((item) => {
      if (category !== "all" && "category" in item && item.category !== category) return false;
      if (normalized.length === 0) return true;
      return `${getName(item)} ${extra(item)}`.toLowerCase().includes(normalized);
    });
  };

  const expertMatches = filterItems(
    experts,
    (expert) => expert.name,
    (expert) => `${expert.description} ${expert.category} ${expert.tags.join(" ")}`,
  );
  const teamMatches = filterItems(
    teams,
    (team) => team.name,
    (team) =>
      `${team.description} ${team.memberIds
        .map((id) => experts.find((expert) => expert.id === id)?.name ?? "")
        .join(" ")}`,
  );
  const mineExperts = experts.filter((expert) => expert.source === "custom");
  const mineTeams = teams.filter((team) => team.source === "custom");

  const chooseExpert = (expert: Expert) => {
    setDraftSelection({ expertId: expert.id });
  };
  const chooseTeam = (team: ExpertTeam) => {
    setDraftSelection({ teamId: team.id });
  };
  const isExpertSelected = (id: string) => draftSelection?.expertId === id;
  const isTeamSelected = (id: string) => draftSelection?.teamId === id;

  const confirmSelection = async () => {
    setError(null);
    if (conflictMessage !== null) {
      setError(conflictMessage);
      return;
    }
    const ok = draftSelection
      ? await expertState.select(draftSelection)
      : await expertState.clear();
    if (!ok) {
      setError(gt`保存专家选择失败，请重试`);
      return;
    }
    onOpenChange(false);
  };

  const saveExpert = async () => {
    if (!editingExpert) return;
    setError(null);
    const skillRefs = (editingExpert.skillRefs ?? []).map((ref) => ref.trim()).filter(Boolean);
    const connectorRefs = (editingExpert.connectorRefs ?? [])
      .map((ref) => ref.trim())
      .filter(Boolean);
    const { skillRefs: _skillRefs, connectorRefs: _connectorRefs, ...editingRest } = editingExpert;
    const payload: Expert = {
      ...editingRest,
      name: editingExpert.name.trim(),
      description: editingExpert.description.trim(),
      category: editingExpert.category.trim(),
      instructions: editingExpert.instructions.trim(),
      initials: editingExpert.initials.trim() || initialsFor(editingExpert.name),
      tags: editingExpert.tags.map((tag) => tag.trim()).filter(Boolean),
      ...(skillRefs.length === 0 ? {} : { skillRefs }),
      ...(connectorRefs.length === 0 ? {} : { connectorRefs }),
      updatedAt: nowIso(),
    };
    if (payload.name.length === 0 || payload.instructions.length === 0) {
      setError(gt`专家名称和角色指令不能为空`);
      return;
    }
    const result =
      payload.createdAt === payload.updatedAt
        ? await createExpert({ environmentId, input: { expert: payload } })
        : await updateExpert({ environmentId, input: { expert: payload } });
    if (result._tag === "Failure" || (result._tag === "Success" && result.value.ok === false)) {
      setError(gt`保存专家失败，请重试`);
      return;
    }
    setEditingExpert(null);
    expertState.refresh();
  };

  const saveTeam = async () => {
    if (!editingTeam) return;
    setError(null);
    const payload: ExpertTeam = {
      ...editingTeam,
      name: editingTeam.name.trim(),
      description: editingTeam.description.trim(),
      memberIds: [...new Set(editingTeam.memberIds)],
      updatedAt: nowIso(),
    };
    if (payload.name.length === 0 || payload.memberIds.length === 0) {
      setError(gt`专家团名称和至少一位成员不能为空`);
      return;
    }
    const context = composeExpertContext({
      selection: { teamId: payload.id },
      experts,
      teams: [...teams.filter((team) => team.id !== payload.id), payload],
    });
    if (context.conflicts.length > 0) {
      setError(gt`所选专家存在冲突，请调整专家选择后再发送。`);
      return;
    }
    const result =
      payload.createdAt === payload.updatedAt
        ? await createTeam({ environmentId, input: { team: payload } })
        : await updateTeam({ environmentId, input: { team: payload } });
    if (result._tag === "Failure" || (result._tag === "Success" && result.value.ok === false)) {
      setError(gt`保存专家团失败，请重试`);
      return;
    }
    setEditingTeam(null);
    expertState.refresh();
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setError(null);
    const result =
      deleteTarget.kind === "expert"
        ? await removeExpert({ environmentId, input: { id: deleteTarget.id } })
        : await removeTeam({ environmentId, input: { id: deleteTarget.id } });
    if (result._tag === "Failure" || (result._tag === "Success" && result.value.ok === false)) {
      setError(gt`删除失败，请重试`);
      return;
    }
    setDeleteTarget(null);
    expertState.refresh();
  };

  const duplicateExpert = async (expert: Expert) => {
    const copy: Expert = {
      ...expert,
      // @effect-diagnostics-next-line cryptoRandomUUID:off - local draft id.
      id: `custom.expert.${crypto.randomUUID()}`,
      name: `${expert.name}（副本）`,
      source: "custom",
      createdAt: nowIso(),
      updatedAt: nowIso(),
    };
    const result = await createExpert({ environmentId, input: { expert: copy } });
    if (result._tag === "Failure" || (result._tag === "Success" && result.value.ok === false)) {
      setError(gt`复制专家失败，请重试`);
      return;
    }
    expertState.refresh();
  };

  const renderExpertCard = (expert: Expert) => (
    <button
      type="button"
      key={expert.id}
      className={`flex w-full flex-col rounded-lg border p-3 text-left transition ${isExpertSelected(expert.id) ? "border-foreground bg-accent/60" : "border-border/70 hover:bg-accent/40"}`}
      onClick={() => chooseExpert(expert)}
    >
      <span className="flex items-center gap-2">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold">
          {expert.initials}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{expert.name}</span>
          <span className="block text-2xs text-muted-foreground">
            {expert.source === "builtin" ? "T3 内置" : "我的专家"} · {expert.category}
          </span>
        </span>
        {isExpertSelected(expert.id) ? <span className="text-xs">已选</span> : null}
      </span>
      <span className="mt-2 line-clamp-2 text-xs text-muted-foreground">{expert.description}</span>
    </button>
  );

  const renderTeamCard = (team: ExpertTeam) => (
    <button
      type="button"
      key={team.id}
      className={`flex w-full flex-col rounded-lg border p-3 text-left transition ${isTeamSelected(team.id) ? "border-foreground bg-accent/60" : "border-border/70 hover:bg-accent/40"}`}
      onClick={() => chooseTeam(team)}
    >
      <span className="flex items-center gap-2">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-semibold">
          {team.name.slice(0, 2).toUpperCase()}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{team.name}</span>
          <span className="block text-2xs text-muted-foreground">
            {team.source === "builtin" ? "T3 内置" : "我的专家团"} · {team.memberIds.length} 位成员
          </span>
        </span>
        {isTeamSelected(team.id) ? <span className="text-xs">已选</span> : null}
      </span>
      <span className="mt-2 line-clamp-2 text-xs text-muted-foreground">{team.description}</span>
    </button>
  );

  const applyRecommendations = async () => {
    if (!draftSelection || !onApplyRecommendations) return;
    setApplyNotice(null);
    const notice = await onApplyRecommendations(draftSelection);
    setApplyNotice(notice);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-h-[90vh] w-[min(64rem,calc(100vw-2rem))] max-w-none overflow-hidden">
        <DialogHeader>
          <DialogTitle>
            <T>选择专家</T>
          </DialogTitle>
          <DialogDescription>
            <T>选择一位专家或一个专家团，确认后应用到当前任务。</T>
          </DialogDescription>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-hidden">
          {draftSelection !== null &&
          (draftRecommendations.skillRefs.length > 0 ||
            draftRecommendations.connectorRefs.length > 0) ? (
            <div className="rounded-md border border-border/70 bg-muted/30 px-2.5 py-2 text-xs text-muted-foreground">
              {draftRecommendations.skillRefs.length > 0 ? (
                <div>
                  <span className="font-medium text-foreground">推荐技能：</span>
                  {draftRecommendations.skillRefs.map((name) => (
                    <span key={name} className="mr-2 inline-block">
                      {name}
                      {skillAvailabilityLabel(name)}
                    </span>
                  ))}
                </div>
              ) : null}
              {draftRecommendations.connectorRefs.length > 0 ? (
                <div className="mt-1">
                  <span className="font-medium text-foreground">推荐连接器：</span>
                  {draftRecommendations.connectorRefs.map((name) => (
                    <span key={name} className="mr-2 inline-block">
                      {name}
                      {availableConnectors.has(name) ? "" : "（未配置）"}
                    </span>
                  ))}
                </div>
              ) : null}
              <div className="mt-2 flex items-center gap-2">
                <Button
                  type="button"
                  size="xs"
                  variant="secondary"
                  onClick={() => void applyRecommendations()}
                >
                  应用推荐
                </Button>
                <span>只启用可用的推荐项，推荐不会自动授权</span>
              </div>
              {applyNotice !== null ? (
                <div className="mt-1 text-2xs text-muted-foreground">{applyNotice}</div>
              ) : null}
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <input
              className="h-8 min-w-48 flex-1 rounded-md border border-border bg-background px-2 text-sm outline-none focus:ring-2 focus:ring-ring focus:ring-inset"
              placeholder={gt`搜索专家`}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            <select
              className="h-8 rounded-md border border-border bg-background px-2 text-xs"
              value={category}
              onChange={(event) => setCategory(event.target.value)}
            >
              <option value="all">全部分类</option>
              {categoryOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
            <select
              className="h-8 rounded-md border border-border bg-background px-2 text-xs"
              value={sort}
              onChange={(event) => setSort(event.target.value as Sort)}
            >
              <option value="recommended">综合</option>
              <option value="hot">最热</option>
              <option value="latest">最新</option>
            </select>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label={gt`关闭专家页面`}
              onClick={() => onOpenChange(false)}
            >
              <XIcon />
            </Button>
          </div>
          <div className="flex gap-1 border-b border-border/60">
            {TAB_LABELS.map((entry) => (
              <button
                key={entry.id}
                type="button"
                className={`px-3 py-2 text-xs ${tab === entry.id ? "border-b-2 border-foreground font-medium" : "text-muted-foreground"}`}
                onClick={() => setTab(entry.id)}
              >
                {entry.label}
              </button>
            ))}
          </div>
          {error !== null ? (
            <div className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {error}
            </div>
          ) : null}
          {conflictMessage !== null ? (
            <div className="rounded-md border border-warning/30 bg-warning/10 px-3 py-2 text-xs text-warning">
              {conflictMessage}
            </div>
          ) : null}
          <div className="min-h-0 flex-1 overflow-y-auto pe-1">
            {expertState.loading && catalog === null ? (
              <p className="py-8 text-center text-sm text-muted-foreground">正在加载专家…</p>
            ) : expertState.error !== null ? (
              <div className="py-8 text-center text-sm text-muted-foreground">
                <p>{expertState.error}</p>
                <button type="button" className="mt-2 underline" onClick={expertState.refresh}>
                  <T>重试</T>
                </button>
              </div>
            ) : (
              <>
                {tab === "experts" ? (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {filterItems(
                      sortItems(expertMatches, sort, recentIds),
                      (expert) => expert.name,
                      (expert) => expert.description,
                    ).map(renderExpertCard)}
                    {expertMatches.length === 0 ? (
                      <p className="text-sm text-muted-foreground">没有匹配的专家</p>
                    ) : null}
                  </div>
                ) : null}
                {tab === "teams" ? (
                  <div className="grid gap-2 sm:grid-cols-2">
                    {filterItems(
                      sortItems(teamMatches, sort, recentIds),
                      (team) => team.name,
                      (team) => team.description,
                    ).map(renderTeamCard)}
                    {teamMatches.length === 0 ? (
                      <p className="text-sm text-muted-foreground">没有匹配的专家团</p>
                    ) : null}
                  </div>
                ) : null}
                {tab === "mine-experts" ? (
                  <div>
                    <div className="mb-2 flex justify-end">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => setEditingExpert(emptyExpert())}
                      >
                        <PlusIcon /> 新建专家
                      </Button>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {mineExperts.map((expert) => (
                        <div key={expert.id} className="rounded-lg border border-border/70 p-3">
                          <button
                            type="button"
                            className="w-full text-left"
                            onClick={() => chooseExpert(expert)}
                          >
                            <span className="block text-sm font-medium">{expert.name}</span>
                            <span className="block text-xs text-muted-foreground">
                              {expert.description}
                            </span>
                          </button>
                          <div className="mt-2 flex gap-1">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              aria-label={`编辑 ${expert.name}`}
                              onClick={() => setEditingExpert(expert)}
                            >
                              <PencilIcon />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              aria-label={`复制 ${expert.name}`}
                              onClick={() => void duplicateExpert(expert)}
                            >
                              <CopyIcon />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              aria-label={`删除 ${expert.name}`}
                              onClick={() => setDeleteTarget({ kind: "expert", id: expert.id })}
                            >
                              <Trash2Icon />
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
                {tab === "mine-teams" ? (
                  <div>
                    <div className="mb-2 flex justify-end">
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => setEditingTeam(emptyTeam())}
                      >
                        <PlusIcon /> 新建专家团
                      </Button>
                    </div>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {mineTeams.map((team) => (
                        <div key={team.id} className="rounded-lg border border-border/70 p-3">
                          <button
                            type="button"
                            className="w-full text-left"
                            onClick={() => chooseTeam(team)}
                          >
                            <span className="block text-sm font-medium">{team.name}</span>
                            <span className="block text-xs text-muted-foreground">
                              {team.memberIds.length} 位成员 · {team.description}
                            </span>
                          </button>
                          <div className="mt-2 flex gap-1">
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              aria-label={`编辑 ${team.name}`}
                              onClick={() => setEditingTeam(team)}
                            >
                              <PencilIcon />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              aria-label={`删除 ${team.name}`}
                              onClick={() => setDeleteTarget({ kind: "team", id: team.id })}
                            >
                              <Trash2Icon />
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </>
            )}
          </div>
          {editingExpert !== null ? (
            <div className="max-h-80 overflow-y-auto rounded-md border border-border p-3">
              <h3 className="mb-2 text-sm font-medium">编辑我的专家</h3>
              <div className="grid gap-2 sm:grid-cols-2">
                <input
                  className="rounded border px-2 py-1 text-sm"
                  placeholder="名称"
                  value={editingExpert.name}
                  onChange={(event) =>
                    setEditingExpert({ ...editingExpert, name: event.target.value })
                  }
                />
                <input
                  className="rounded border px-2 py-1 text-sm"
                  placeholder="分类"
                  value={editingExpert.category}
                  onChange={(event) =>
                    setEditingExpert({ ...editingExpert, category: event.target.value })
                  }
                />
                <input
                  className="rounded border px-2 py-1 text-sm"
                  placeholder="简介"
                  value={editingExpert.description}
                  onChange={(event) =>
                    setEditingExpert({ ...editingExpert, description: event.target.value })
                  }
                />
                <input
                  className="rounded border px-2 py-1 text-sm"
                  placeholder="标签（逗号分隔）"
                  value={editingExpert.tags.join(", ")}
                  onChange={(event) =>
                    setEditingExpert({
                      ...editingExpert,
                      tags: event.target.value.split(",").map((tag) => tag.trim()),
                    })
                  }
                />
                <input
                  className="rounded border px-2 py-1 text-sm"
                  placeholder="推荐技能（逗号分隔，技能名称）"
                  value={(editingExpert.skillRefs ?? []).join(", ")}
                  onChange={(event) =>
                    setEditingExpert({
                      ...editingExpert,
                      skillRefs: event.target.value.split(",").map((ref) => ref.trim()),
                    })
                  }
                />
                <input
                  className="rounded border px-2 py-1 text-sm"
                  placeholder="推荐连接器（逗号分隔，连接器标识）"
                  value={(editingExpert.connectorRefs ?? []).join(", ")}
                  onChange={(event) =>
                    setEditingExpert({
                      ...editingExpert,
                      connectorRefs: event.target.value.split(",").map((ref) => ref.trim()),
                    })
                  }
                />
                <select
                  className="rounded border px-2 py-1 text-sm"
                  value={editingExpert.icon}
                  onChange={(event) =>
                    setEditingExpert({
                      ...editingExpert,
                      icon: event.target.value as Expert["icon"],
                    })
                  }
                >
                  {ICON_OPTIONS.map((icon) => (
                    <option key={icon} value={icon}>
                      {icon}
                    </option>
                  ))}
                </select>
                <textarea
                  className="min-h-24 rounded border px-2 py-1 text-sm sm:col-span-2"
                  placeholder="系统提示 / 角色指令"
                  value={editingExpert.instructions}
                  onChange={(event) =>
                    setEditingExpert({ ...editingExpert, instructions: event.target.value })
                  }
                />
              </div>
              <div className="mt-2 flex gap-2">
                <Button type="button" size="sm" onClick={() => void saveExpert()}>
                  保存
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setEditingExpert(null)}
                >
                  取消
                </Button>
              </div>
            </div>
          ) : null}
          {editingTeam !== null ? (
            <div className="max-h-80 overflow-y-auto rounded-md border border-border p-3">
              <h3 className="mb-2 text-sm font-medium">编辑我的专家团</h3>
              <input
                className="mb-2 w-full rounded border px-2 py-1 text-sm"
                placeholder="名称"
                value={editingTeam.name}
                onChange={(event) => setEditingTeam({ ...editingTeam, name: event.target.value })}
              />
              <input
                className="mb-2 w-full rounded border px-2 py-1 text-sm"
                placeholder="简介"
                value={editingTeam.description}
                onChange={(event) =>
                  setEditingTeam({ ...editingTeam, description: event.target.value })
                }
              />
              <div className="max-h-40 overflow-y-auto rounded border p-2">
                {experts.map((expert) => {
                  const index = editingTeam.memberIds.indexOf(expert.id);
                  return (
                    <div key={expert.id} className="flex items-center gap-2 py-1 text-xs">
                      <span className="flex-1">{expert.name}</span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        disabled={index <= 0}
                        aria-label={`上移 ${expert.name}`}
                        onClick={() => {
                          const next = [...editingTeam.memberIds];
                          [next[index - 1], next[index]] = [next[index]!, next[index - 1]!];
                          setEditingTeam({ ...editingTeam, memberIds: next });
                        }}
                      >
                        <ArrowUpIcon />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-xs"
                        disabled={index < 0 || index >= editingTeam.memberIds.length - 1}
                        aria-label={`下移 ${expert.name}`}
                        onClick={() => {
                          const next = [...editingTeam.memberIds];
                          [next[index], next[index + 1]] = [next[index + 1]!, next[index]!];
                          setEditingTeam({ ...editingTeam, memberIds: next });
                        }}
                      >
                        <ArrowDownIcon />
                      </Button>
                      <input
                        type="checkbox"
                        checked={index >= 0}
                        aria-label={`选择 ${expert.name}`}
                        onChange={(event) => {
                          const next = event.target.checked
                            ? [...editingTeam.memberIds, expert.id]
                            : editingTeam.memberIds.filter((id) => id !== expert.id);
                          setEditingTeam({ ...editingTeam, memberIds: next });
                        }}
                      />
                    </div>
                  );
                })}
              </div>
              <div className="mt-2 flex gap-2">
                <Button type="button" size="sm" onClick={() => void saveTeam()}>
                  保存
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setEditingTeam(null)}
                >
                  取消
                </Button>
              </div>
            </div>
          ) : null}
        </div>
        {deleteTarget !== null ? (
          <div className="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-sm">
            确认删除？此操作不可撤销。
            <div className="mt-2 flex gap-2">
              <Button
                type="button"
                variant="destructive"
                size="sm"
                onClick={() => void confirmDelete()}
              >
                确认删除
              </Button>
              <Button type="button" variant="ghost" size="sm" onClick={() => setDeleteTarget(null)}>
                取消
              </Button>
            </div>
          </div>
        ) : null}
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            type="button"
            disabled={draftSelection === null}
            onClick={() => void confirmSelection()}
          >
            确认
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
