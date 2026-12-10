/* oxlint-disable t3code/no-untranslated-copy -- local Chinese expert library copy */
import { expertRecommendationsFor } from "@t3tools/contracts";
import type { EnvironmentId, Expert, ExpertSelection, ExpertTeam } from "@t3tools/contracts";
import {
  ArrowDownUpIcon,
  BotIcon,
  ChevronLeftIcon,
  FlaskConicalIcon,
  Globe2Icon,
  HammerIcon,
  LayersIcon,
  MonitorCogIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  ShieldCheckIcon,
  Trash2Icon,
  UsersIcon,
  WrenchIcon,
} from "lucide-react";
import { useDeferredValue, useState, type ReactNode } from "react";

import { useAtomCommand } from "../../state/use-atom-command";
import {
  expertCreateExpert,
  expertCreateTeam,
  expertDeleteExpert,
  expertDeleteTeam,
  expertUpdateExpert,
  expertUpdateTeam,
} from "../../state/experts";
import type { useExpertSelection } from "../chat/useExpertSelection";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { ManagementSectionHeader } from "./ManagementPage";

type ExpertKind = "experts" | "teams";
type ExpertSort = "recommended" | "hot" | "latest";
type ExpertScope = "all" | "mine";

const EXPERT_ICONS: Readonly<Record<Expert["icon"], typeof BotIcon>> = {
  agent: BotIcon,
  system: MonitorCogIcon,
  web: Globe2Icon,
  stack: LayersIcon,
  review: ShieldCheckIcon,
  research: FlaskConicalIcon,
};

const CATEGORY_ICONS: Readonly<Record<string, typeof BotIcon>> = {
  工程: HammerIcon,
  运维: WrenchIcon,
  质量: ShieldCheckIcon,
  研究: FlaskConicalIcon,
};

const CATEGORY_ACCENTS = [
  "bg-linear-to-br from-sky-500/10 to-cyan-400/5 text-sky-600 dark:text-sky-300",
  "bg-linear-to-br from-violet-500/10 to-fuchsia-400/5 text-violet-600 dark:text-violet-300",
  "bg-linear-to-br from-amber-500/10 to-orange-400/5 text-amber-600 dark:text-amber-300",
  "bg-linear-to-br from-emerald-500/10 to-teal-400/5 text-emerald-600 dark:text-emerald-300",
  "bg-linear-to-br from-rose-500/10 to-pink-400/5 text-rose-600 dark:text-rose-300",
] as const;

const SORT_OPTIONS: ReadonlyArray<{ readonly id: ExpertSort; readonly label: string }> = [
  { id: "recommended", label: "综合" },
  { id: "hot", label: "最热" },
  { id: "latest", label: "最新" },
];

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

function categoryAccent(category: string): string {
  let hash = 0;
  for (const character of category) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  return CATEGORY_ACCENTS[hash % CATEGORY_ACCENTS.length]!;
}

function categoryIcon(category: string): typeof BotIcon {
  return CATEGORY_ICONS[category] ?? BotIcon;
}

function formatLastUsed(value: string | undefined): string | null {
  if (value === undefined) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat("zh-CN", { month: "2-digit", day: "2-digit" }).format(date);
}

interface ExpertEditorState {
  readonly kind: "expert";
  readonly mode: "create" | "edit";
  readonly draft: Expert;
}

interface TeamEditorState {
  readonly kind: "team";
  readonly mode: "create" | "edit";
  readonly draft: ExpertTeam;
}

type EditorState = ExpertEditorState | TeamEditorState;

type DeleteTarget = {
  readonly kind: "expert" | "team";
  readonly id: string;
  readonly name: string;
};
export function ExpertsLibraryPage({
  environmentId,
  expertState,
  onApplyRecommendations,
  availableSkillNames = [],
  disabledSkillNames = [],
  availableConnectorNames = [],
}: {
  readonly environmentId: EnvironmentId;
  readonly expertState: ReturnType<typeof useExpertSelection>;
  readonly onApplyRecommendations?:
    | ((selection: ExpertSelection) => Promise<string | null>)
    | undefined;
  readonly availableSkillNames?: ReadonlyArray<string> | undefined;
  readonly disabledSkillNames?: ReadonlyArray<string> | undefined;
  readonly availableConnectorNames?: ReadonlyArray<string> | undefined;
}) {
  const [scope, setScope] = useState<ExpertScope>("all");
  const [kind, setKind] = useState<ExpertKind>("experts");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [sort, setSort] = useState<ExpertSort>("recommended");
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);
  const [detail, setDetail] = useState<
    | { readonly kind: "expert"; readonly value: Expert }
    | { readonly kind: "team"; readonly value: ExpertTeam }
    | null
  >(null);
  const [error, setError] = useState<string | null>(null);
  const [applyNotice, setApplyNotice] = useState<string | null>(null);
  const [applyBusy, setApplyBusy] = useState(false);

  const createExpert = useAtomCommand(expertCreateExpert, { reportFailure: false });
  const updateExpert = useAtomCommand(expertUpdateExpert, { reportFailure: false });
  const removeExpert = useAtomCommand(expertDeleteExpert, { reportFailure: false });
  const createTeam = useAtomCommand(expertCreateTeam, { reportFailure: false });
  const updateTeam = useAtomCommand(expertUpdateTeam, { reportFailure: false });
  const removeTeam = useAtomCommand(expertDeleteTeam, { reportFailure: false });

  const catalog = expertState.catalog;
  const allExperts = catalog?.experts ?? [];
  const allTeams = catalog?.teams ?? [];
  const recentEntries = catalog?.recent ?? [];

  const selectionRecommendations =
    expertState.selection === null
      ? null
      : expertRecommendationsFor({
          selection: expertState.selection,
          experts: allExperts,
          teams: allTeams,
        });
  const availableSkillsLower = new Set(availableSkillNames.map((name) => name.toLowerCase()));
  const disabledSkillsLower = new Set(disabledSkillNames.map((name) => name.toLowerCase()));
  const availableConnectors = new Set(availableConnectorNames);
  const skillAvailabilityLabel = (name: string) =>
    disabledSkillsLower.has(name.toLowerCase())
      ? "（已停用）"
      : availableSkillsLower.has(name.toLowerCase())
        ? ""
        : "（未导入）";

  const usageById = (() => {
    const usage = new Map<string, { readonly count: number; readonly lastUsedAt: string }>();
    for (const entry of recentEntries) {
      usage.set(entry.id, { count: entry.count ?? 1, lastUsedAt: entry.usedAt });
    }
    return usage;
  })();

  const recentRank = (() => {
    const rank = new Map<string, number>();
    recentEntries.forEach((entry, index) => {
      if (!rank.has(entry.id)) rank.set(entry.id, index);
    });
    return rank;
  })();

  const sourceExperts =
    scope === "mine" ? allExperts.filter((expert) => expert.source === "custom") : allExperts;
  const sourceTeams =
    scope === "mine" ? allTeams.filter((team) => team.source === "custom") : allTeams;

  const categories = (() => {
    const counts = new Map<string, number>();
    for (const expert of sourceExperts) {
      counts.set(expert.category, (counts.get(expert.category) ?? 0) + 1);
    }
    return [...counts.entries()].sort(
      (left, right) => right[1] - left[1] || left[0].localeCompare(right[0]),
    );
  })();

  const deferredQuery = useDeferredValue(query);
  const normalizedQuery = deferredQuery.trim().toLowerCase();

  const matchesQueryExpert = (expert: Expert) => {
    if (category !== "all" && expert.category !== category) return false;
    if (normalizedQuery.length === 0) return true;
    return `${expert.name} ${expert.description} ${expert.category} ${expert.tags.join(" ")}`
      .toLowerCase()
      .includes(normalizedQuery);
  };

  const matchesQueryTeam = (team: ExpertTeam) => {
    if (normalizedQuery.length === 0) return true;
    const memberNames = team.memberIds
      .map((id) => allExperts.find((expert) => expert.id === id)?.name ?? "")
      .join(" ");
    return `${team.name} ${team.description} ${memberNames}`
      .toLowerCase()
      .includes(normalizedQuery);
  };

  const sortItems = <T extends { readonly id: string; readonly createdAt: string }>(
    items: ReadonlyArray<T>,
  ): T[] => {
    const copy = [...items];
    if (sort === "latest") {
      return copy.sort((left, right) => right.createdAt.localeCompare(left.createdAt));
    }
    if (sort === "hot") {
      return copy.sort((left, right) => {
        const usage = (usageById.get(right.id)?.count ?? 0) - (usageById.get(left.id)?.count ?? 0);
        return usage === 0 ? left.id.localeCompare(right.id) : usage;
      });
    }
    return copy.sort((left, right) => {
      const leftRank = recentRank.get(left.id) ?? Number.MAX_SAFE_INTEGER;
      const rightRank = recentRank.get(right.id) ?? Number.MAX_SAFE_INTEGER;
      return leftRank === rightRank ? left.id.localeCompare(right.id) : leftRank - rightRank;
    });
  };

  const visibleExperts = sortItems(sourceExperts.filter(matchesQueryExpert));
  const visibleTeams = sortItems(sourceTeams.filter(matchesQueryTeam));

  const openCreate = () => {
    setError(null);
    setEditor(
      kind === "experts"
        ? { kind: "expert", mode: "create", draft: emptyExpert() }
        : { kind: "team", mode: "create", draft: emptyTeam() },
    );
  };

  const selectEntity = async (kind: "expert" | "team", id: string) => {
    setError(null);
    setApplyNotice(null);
    const ok = await expertState.select(kind === "expert" ? { expertId: id } : { teamId: id });
    if (!ok) setError("保存专家选择失败，请重试。");
  };

  const applyRecommendations = async () => {
    if (expertState.selection === null || onApplyRecommendations === undefined) return;
    setApplyBusy(true);
    setApplyNotice(null);
    const notice = await onApplyRecommendations(expertState.selection);
    setApplyNotice(notice);
    setApplyBusy(false);
  };

  const saveExpert = async (draft: Expert, mode: "create" | "edit") => {
    setError(null);
    const payload: Expert = {
      ...draft,
      name: draft.name.trim(),
      description: draft.description.trim(),
      category: draft.category.trim() || "自定义",
      instructions: draft.instructions.trim(),
      initials: draft.initials.trim() || initialsFor(draft.name),
      tags: draft.tags.map((tag) => tag.trim()).filter(Boolean),
      updatedAt: nowIso(),
    };
    if (
      payload.name.length === 0 ||
      payload.description.length === 0 ||
      payload.instructions.length === 0
    ) {
      setError("专家名称、简介和角色指令不能为空。");
      return false;
    }
    const result =
      mode === "create"
        ? await createExpert({ environmentId, input: { expert: payload } })
        : await updateExpert({ environmentId, input: { expert: payload } });
    if (result._tag === "Failure" || (result._tag === "Success" && result.value.ok === false)) {
      setError(
        result._tag === "Success"
          ? (result.value.error ?? "保存专家失败，请重试。")
          : "保存专家失败，请重试。",
      );
      return false;
    }
    expertState.refresh();
    return true;
  };

  const saveTeam = async (draft: ExpertTeam, mode: "create" | "edit") => {
    setError(null);
    const payload: ExpertTeam = {
      ...draft,
      name: draft.name.trim(),
      description: draft.description.trim(),
      memberIds: [...new Set(draft.memberIds)],
      updatedAt: nowIso(),
    };
    if (
      payload.name.length === 0 ||
      payload.description.length === 0 ||
      payload.memberIds.length === 0
    ) {
      setError("专家团名称、简介和至少一位成员不能为空。");
      return false;
    }
    const result =
      mode === "create"
        ? await createTeam({ environmentId, input: { team: payload } })
        : await updateTeam({ environmentId, input: { team: payload } });
    if (result._tag === "Failure" || (result._tag === "Success" && result.value.ok === false)) {
      setError(
        result._tag === "Success"
          ? (result.value.error ?? "保存专家团失败，请重试。")
          : "保存专家团失败，请重试。",
      );
      return false;
    }
    expertState.refresh();
    return true;
  };

  const confirmDelete = async () => {
    if (deleteTarget === null) return;
    setError(null);
    const result =
      deleteTarget.kind === "expert"
        ? await removeExpert({ environmentId, input: { id: deleteTarget.id } })
        : await removeTeam({ environmentId, input: { id: deleteTarget.id } });
    if (result._tag === "Failure" || (result._tag === "Success" && result.value.ok === false)) {
      setError(
        result._tag === "Success"
          ? (result.value.error ?? "删除失败，请重试。")
          : "删除失败，请重试。",
      );
      return;
    }
    setDeleteTarget(null);
    if (detail?.value.id === deleteTarget.id) setDetail(null);
    expertState.refresh();
  };

  const renderUsage = (id: string) => {
    const usage = usageById.get(id);
    return usage === undefined ? "使用量暂无" : `使用量 ${usage.count}`;
  };
  const renderExpertCard = (expert: Expert) => {
    const Icon = EXPERT_ICONS[expert.icon];
    return (
      <article
        key={expert.id}
        className="group flex min-h-44 cursor-pointer flex-col rounded-xl border border-border/70 bg-card p-4 text-left transition-[border-color,box-shadow,translate] duration-150 hover:-translate-y-px hover:border-border hover:shadow-sm"
        onClick={() => setDetail({ kind: "expert", value: expert })}
      >
        <div className="flex items-start gap-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-linear-to-br from-primary/15 to-primary/5 text-primary ring-1 ring-primary/10 ring-inset">
            <Icon className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <h3 className="truncate text-sm font-semibold">{expert.name}</h3>
              <Badge variant={expert.source === "builtin" ? "outline" : "secondary"} size="sm">
                {expert.source === "builtin" ? "内置" : "我的"}
              </Badge>
            </div>
            <p className="mt-0.5 text-2xs text-muted-foreground">
              {expert.category} · {expert.initials}
            </p>
          </div>
          {scope === "mine" ? (
            <div className="flex shrink-0 items-center gap-0.5 opacity-70 transition-opacity group-hover:opacity-100">
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={`编辑 ${expert.name}`}
                onClick={(event) => {
                  event.stopPropagation();
                  setEditor({ kind: "expert", mode: "edit", draft: expert });
                }}
              >
                <PencilIcon />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-xs"
                aria-label={`删除 ${expert.name}`}
                onClick={(event) => {
                  event.stopPropagation();
                  setDeleteTarget({ kind: "expert", id: expert.id, name: expert.name });
                }}
              >
                <Trash2Icon />
              </Button>
            </div>
          ) : null}
        </div>
        <p className="mt-3 line-clamp-2 min-h-9 text-xs leading-4.5 text-muted-foreground">
          {expert.description}
        </p>
        <div className="mt-3 flex flex-wrap gap-1">
          {expert.tags.slice(0, 3).map((tag) => (
            <Badge key={tag} variant="secondary" size="sm">
              {tag}
            </Badge>
          ))}
        </div>
        <div className="mt-auto flex items-center justify-between gap-2 border-t border-border/60 pt-3 text-2xs text-muted-foreground">
          <span>{renderUsage(expert.id)}</span>
          <div className="flex items-center gap-1">
            <span>{formatLastUsed(usageById.get(expert.id)?.lastUsedAt) ?? "尚未使用"}</span>
            <Button
              type="button"
              size="xs"
              variant={expertState.selection?.expertId === expert.id ? "secondary" : "outline"}
              onClick={(event) => {
                event.stopPropagation();
                void selectEntity("expert", expert.id);
              }}
            >
              {expertState.selection?.expertId === expert.id ? "当前" : "使用"}
            </Button>
          </div>
        </div>
      </article>
    );
  };

  const renderTeamCard = (team: ExpertTeam) => (
    <article
      key={team.id}
      className="group flex min-h-44 cursor-pointer flex-col rounded-xl border border-border/70 bg-card p-4 text-left transition-[border-color,box-shadow,translate] duration-150 hover:-translate-y-px hover:border-border hover:shadow-sm"
      onClick={() => setDetail({ kind: "team", value: team })}
    >
      <div className="flex items-start gap-3">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-linear-to-br from-primary/15 to-primary/5 text-primary ring-1 ring-primary/10 ring-inset">
          <UsersIcon className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <h3 className="truncate text-sm font-semibold">{team.name}</h3>
            <Badge variant={team.source === "builtin" ? "outline" : "secondary"} size="sm">
              {team.source === "builtin" ? "内置" : "我的"}
            </Badge>
          </div>
          <p className="mt-0.5 text-2xs text-muted-foreground">
            {team.memberIds.length} 位成员 · 专家团
          </p>
        </div>
        {scope === "mine" ? (
          <div className="flex shrink-0 items-center gap-0.5 opacity-70 transition-opacity group-hover:opacity-100">
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={`编辑 ${team.name}`}
              onClick={(event) => {
                event.stopPropagation();
                setEditor({ kind: "team", mode: "edit", draft: team });
              }}
            >
              <PencilIcon />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={`删除 ${team.name}`}
              onClick={(event) => {
                event.stopPropagation();
                setDeleteTarget({ kind: "team", id: team.id, name: team.name });
              }}
            >
              <Trash2Icon />
            </Button>
          </div>
        ) : null}
      </div>
      <p className="mt-3 line-clamp-2 min-h-9 text-xs leading-4.5 text-muted-foreground">
        {team.description}
      </p>
      <div className="mt-3 flex flex-wrap gap-1">
        {team.memberIds.slice(0, 3).map((id) => {
          const member = allExperts.find((expert) => expert.id === id);
          return member === undefined ? null : (
            <Badge key={id} variant="secondary" size="sm">
              {member.name}
            </Badge>
          );
        })}
      </div>
      <div className="mt-auto flex items-center justify-between gap-2 border-t border-border/60 pt-3 text-2xs text-muted-foreground">
        <span>{renderUsage(team.id)}</span>
        <div className="flex items-center gap-1">
          <span>{formatLastUsed(usageById.get(team.id)?.lastUsedAt) ?? "尚未使用"}</span>
          <Button
            type="button"
            size="xs"
            variant={expertState.selection?.teamId === team.id ? "secondary" : "outline"}
            onClick={(event) => {
              event.stopPropagation();
              void selectEntity("team", team.id);
            }}
          >
            {expertState.selection?.teamId === team.id ? "当前" : "使用"}
          </Button>
        </div>
      </div>
    </article>
  );
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 py-4 sm:px-5">
        <ManagementSectionHeader
          title={scope === "mine" ? "我的专家" : "发现专家"}
          description={
            scope === "mine"
              ? "管理当前环境中的自定义专家与专家团。导入本地 .md 专家文件将在后续版本提供。"
              : "从研伴已加载的专家目录中浏览；没有真实专家数据时保持为空，不生成示例数据。"
          }
          actions={
            <>
              <Button
                type="button"
                variant={scope === "mine" ? "secondary" : "outline"}
                size="sm"
                onClick={() => {
                  setScope(scope === "mine" ? "all" : "mine");
                  setCategory("all");
                }}
              >
                {scope === "mine" ? <ChevronLeftIcon /> : <UsersIcon />}
                {scope === "mine" ? "返回全部专家" : "我的专家"}
              </Button>
              {scope === "mine" ? (
                <>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled
                    title="后续支持读取用户本地专家 .md 及对应文件导入复刻专家"
                  >
                    <PlusIcon />
                    导入专家
                  </Button>
                  <Button type="button" size="sm" onClick={openCreate}>
                    <PlusIcon />
                    {kind === "experts" ? "新建专家" : "新建专家团"}
                  </Button>
                </>
              ) : null}
            </>
          }
        />

        {selectionRecommendations !== null &&
        (selectionRecommendations.skillRefs.length > 0 ||
          selectionRecommendations.connectorRefs.length > 0) ? (
          <div className="rounded-md border border-border/70 bg-muted/30 px-2.5 py-2 text-xs text-muted-foreground">
            {selectionRecommendations.skillRefs.length > 0 ? (
              <div>
                <span className="font-medium text-foreground">推荐技能：</span>
                {selectionRecommendations.skillRefs.map((name) => (
                  <span key={name} className="mr-2 inline-block">
                    {name}
                    {skillAvailabilityLabel(name)}
                  </span>
                ))}
              </div>
            ) : null}
            {selectionRecommendations.connectorRefs.length > 0 ? (
              <div className="mt-1">
                <span className="font-medium text-foreground">推荐连接器：</span>
                {selectionRecommendations.connectorRefs.map((name) => (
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
                disabled={onApplyRecommendations === undefined || applyBusy}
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
        {categories.length > 0 && kind === "experts" ? (
          <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
            {categories.slice(0, 4).map(([name, count]) => {
              const Icon = categoryIcon(name);
              return (
                <button
                  key={name}
                  type="button"
                  aria-pressed={category === name}
                  className={`relative overflow-hidden rounded-xl border p-3.5 text-left transition-[border-color,box-shadow] ${categoryAccent(name)} ${
                    category === name
                      ? "border-primary/40 shadow-sm"
                      : "border-border/60 hover:border-border"
                  }`}
                  onClick={() => setCategory(category === name ? "all" : name)}
                >
                  <span className="flex items-center gap-2">
                    <span className="flex size-8 items-center justify-center rounded-lg bg-background/65 ring-1 ring-black/5 ring-inset dark:ring-white/10">
                      <Icon className="size-4" />
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-semibold text-foreground">
                        {name}
                      </span>
                      <span className="block text-2xs text-muted-foreground">{count} 位专家</span>
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}

        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-48 flex-1">
            <SearchIcon className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              className="h-8 w-full rounded-lg border border-input bg-background pl-8 pr-3 text-sm outline-none transition-shadow focus:ring-2 focus:ring-ring focus:ring-inset"
              placeholder="搜索专家"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
          <div className="flex items-center gap-0.5 rounded-lg bg-muted/70 p-0.5">
            {(["experts", "teams"] as const).map((id) => (
              <button
                key={id}
                type="button"
                aria-pressed={kind === id}
                className={`h-7 rounded-md px-3 text-xs font-medium transition-colors ${
                  kind === id
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground"
                }`}
                onClick={() => setKind(id)}
              >
                {id === "experts" ? "专家" : "专家团"}
              </button>
            ))}
          </div>
          <label className="relative">
            <ArrowDownUpIcon className="pointer-events-none absolute left-2 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
            <select
              aria-label="排序"
              className="h-8 appearance-none rounded-lg border border-input bg-background pl-7 pr-7 text-xs outline-none focus:ring-2 focus:ring-ring focus:ring-inset"
              value={sort}
              onChange={(event) => setSort(event.target.value as ExpertSort)}
            >
              {SORT_OPTIONS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>
          <select
            aria-label="分类筛选"
            className="h-8 rounded-lg border border-input bg-background px-2.5 text-xs outline-none focus:ring-2 focus:ring-ring focus:ring-inset"
            value={category}
            onChange={(event) => setCategory(event.target.value)}
          >
            <option value="all">全部分类</option>
            {categories.map(([name]) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </div>

        {error !== null ? (
          <div
            role="alert"
            className="rounded-lg border border-destructive/30 bg-destructive/8 px-3 py-2 text-xs text-destructive"
          >
            {error}
          </div>
        ) : null}

        {expertState.loading && catalog === null ? (
          <div className="py-16 text-center text-sm text-muted-foreground">正在加载专家…</div>
        ) : kind === "experts" ? (
          visibleExperts.length === 0 ? (
            <EmptyExpertState scope={scope} />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {visibleExperts.map(renderExpertCard)}
            </div>
          )
        ) : visibleTeams.length === 0 ? (
          <EmptyTeamState scope={scope} />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {visibleTeams.map(renderTeamCard)}
          </div>
        )}
      </div>

      {editor !== null ? (
        <ExpertEditorDialog
          editor={editor}
          experts={allExperts}
          onCancel={() => setEditor(null)}
          onSaveExpert={saveExpert}
          onSaveTeam={saveTeam}
          onSaved={() => setEditor(null)}
        />
      ) : null}

      {detail !== null ? (
        <ExpertDetailDialog
          detail={detail}
          experts={allExperts}
          usage={usageById.get(detail.value.id)}
          onClose={() => setDetail(null)}
          onEdit={() => {
            setEditor(
              detail.kind === "expert"
                ? { kind: "expert", mode: "edit", draft: detail.value }
                : { kind: "team", mode: "edit", draft: detail.value },
            );
            setDetail(null);
          }}
          canEdit={detail.value.source === "custom"}
        />
      ) : null}

      {deleteTarget !== null ? (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/35 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-[min(28rem,92vw)] rounded-xl border border-border bg-popover p-5 shadow-xl">
            <h3 className="text-base font-semibold">确认删除</h3>
            <p className="mt-2 text-sm text-muted-foreground">
              确认删除「{deleteTarget.name}」？此操作不可撤销。
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <Button type="button" variant="ghost" onClick={() => setDeleteTarget(null)}>
                取消
              </Button>
              <Button type="button" variant="destructive" onClick={() => void confirmDelete()}>
                确认删除
              </Button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
function EmptyExpertState({ scope }: { readonly scope: ExpertScope }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border/80 px-6 py-16 text-center">
      <BotIcon className="size-8 text-muted-foreground/50" />
      <p className="text-sm font-medium">
        {scope === "mine" ? "还没有自定义专家" : "暂无专家数据"}
      </p>
      <p className="max-w-md text-xs leading-5 text-muted-foreground">
        {scope === "mine"
          ? "可以新建专家或专家团；后续会支持从本地专家 .md 及对应文件导入复刻。"
          : "当前环境没有可用的真实专家目录。研伴不会用示例数据填充此页。"}
      </p>
    </div>
  );
}

function EmptyTeamState({ scope }: { readonly scope: ExpertScope }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border/80 px-6 py-16 text-center">
      <UsersIcon className="size-8 text-muted-foreground/50" />
      <p className="text-sm font-medium">
        {scope === "mine" ? "还没有自定义专家团" : "暂无专家团数据"}
      </p>
      <p className="max-w-md text-xs leading-5 text-muted-foreground">
        {scope === "mine"
          ? "新建专家团，把多位专家按顺序组合使用。"
          : "当前环境没有可用的真实专家团。"}
      </p>
    </div>
  );
}

function ExpertEditorDialog({
  editor,
  experts,
  onCancel,
  onSaveExpert,
  onSaveTeam,
  onSaved,
}: {
  readonly editor: EditorState;
  readonly experts: ReadonlyArray<Expert>;
  readonly onCancel: () => void;
  readonly onSaveExpert: (draft: Expert, mode: "create" | "edit") => Promise<boolean>;
  readonly onSaveTeam: (draft: ExpertTeam, mode: "create" | "edit") => Promise<boolean>;
  readonly onSaved: () => void;
}) {
  const [draft, setDraft] = useState<Expert | ExpertTeam>(editor.draft);
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    setSaving(true);
    const ok =
      editor.kind === "expert"
        ? await onSaveExpert(draft as Expert, editor.mode)
        : await onSaveTeam(draft as ExpertTeam, editor.mode);
    setSaving(false);
    if (ok) onSaved();
  };

  return (
    <Dialog open onOpenChange={(next) => (!next ? onCancel() : undefined)}>
      <DialogPopup className="max-h-[88vh] w-[min(42rem,calc(100vw-2rem))] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {editor.kind === "expert"
              ? editor.mode === "create"
                ? "新建专家"
                : "编辑专家"
              : editor.mode === "create"
                ? "新建专家团"
                : "编辑专家团"}
          </DialogTitle>
          <DialogDescription>
            {editor.kind === "expert"
              ? "专家指令会作为系统提示注入到使用该专家的会话。"
              : "专家团成员按顺序协作，每个成员的指令会分段注入。"}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 px-6 pb-2">
          {editor.kind === "expert" ? (
            <>
              <Field label="名称">
                <Input
                  value={(draft as Expert).name}
                  onChange={(event) => setDraft({ ...(draft as Expert), name: event.target.value })}
                />
              </Field>
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label="分类">
                  <Input
                    value={(draft as Expert).category}
                    onChange={(event) =>
                      setDraft({ ...(draft as Expert), category: event.target.value })
                    }
                  />
                </Field>
                <Field label="标签（逗号分隔）">
                  <Input
                    value={(draft as Expert).tags.join(", ")}
                    onChange={(event) =>
                      setDraft({
                        ...(draft as Expert),
                        tags: event.target.value.split(",").map((tag) => tag.trim()),
                      })
                    }
                  />
                </Field>
              </div>
              <Field label="简介">
                <Textarea
                  rows={2}
                  value={(draft as Expert).description}
                  onChange={(event) =>
                    setDraft({ ...(draft as Expert), description: event.target.value })
                  }
                />
              </Field>
              <Field label="角色指令">
                <Textarea
                  rows={7}
                  value={(draft as Expert).instructions}
                  onChange={(event) =>
                    setDraft({ ...(draft as Expert), instructions: event.target.value })
                  }
                />
              </Field>
            </>
          ) : (
            <>
              <Field label="名称">
                <Input
                  value={(draft as ExpertTeam).name}
                  onChange={(event) =>
                    setDraft({ ...(draft as ExpertTeam), name: event.target.value })
                  }
                />
              </Field>
              <Field label="简介">
                <Textarea
                  rows={2}
                  value={(draft as ExpertTeam).description}
                  onChange={(event) =>
                    setDraft({ ...(draft as ExpertTeam), description: event.target.value })
                  }
                />
              </Field>
              <div className="rounded-lg border border-border/70 p-2">
                <p className="px-1 pb-1 text-xs font-medium text-muted-foreground">
                  选择成员（按选择顺序协作）
                </p>
                <div className="max-h-52 overflow-y-auto">
                  {experts.map((expert) => {
                    const selected = (draft as ExpertTeam).memberIds.includes(expert.id);
                    return (
                      <label
                        key={expert.id}
                        className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1.5 text-sm hover:bg-accent/50"
                      >
                        <input
                          type="checkbox"
                          checked={selected}
                          onChange={(event) =>
                            setDraft({
                              ...(draft as ExpertTeam),
                              memberIds: event.target.checked
                                ? [...(draft as ExpertTeam).memberIds, expert.id]
                                : (draft as ExpertTeam).memberIds.filter((id) => id !== expert.id),
                            })
                          }
                        />
                        <span className="min-w-0 flex-1 truncate">{expert.name}</span>
                        <span className="text-2xs text-muted-foreground">{expert.category}</span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onCancel} disabled={saving}>
            取消
          </Button>
          <Button type="button" onClick={() => void submit()} disabled={saving}>
            {saving ? "保存中…" : "保存"}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
function ExpertDetailDialog({
  detail,
  experts,
  usage,
  onClose,
  onEdit,
  canEdit,
}: {
  readonly detail:
    | { readonly kind: "expert"; readonly value: Expert }
    | { readonly kind: "team"; readonly value: ExpertTeam };
  readonly experts: ReadonlyArray<Expert>;
  readonly usage: { readonly count: number; readonly lastUsedAt: string } | undefined;
  readonly onClose: () => void;
  readonly onEdit: () => void;
  readonly canEdit: boolean;
}) {
  return (
    <Dialog open onOpenChange={(next) => (!next ? onClose() : undefined)}>
      <DialogPopup className="max-h-[86vh] w-[min(44rem,calc(100vw-2rem))] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{detail.value.name}</DialogTitle>
          <DialogDescription>
            {detail.kind === "expert"
              ? "专家详情"
              : `${detail.value.memberIds.length} 位成员组成的专家团`}
            {usage === undefined ? " · 使用量暂无数据" : ` · 已使用 ${usage.count} 次`}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 px-6 pb-4 text-sm">
          <p className="text-muted-foreground">{detail.value.description}</p>
          {detail.kind === "expert" ? (
            <>
              <div className="flex flex-wrap gap-1">
                <Badge variant="outline" size="sm">
                  {detail.value.category}
                </Badge>
                {detail.value.tags.map((tag) => (
                  <Badge key={tag} variant="secondary" size="sm">
                    {tag}
                  </Badge>
                ))}
              </div>
              <div>
                <p className="mb-1 text-xs font-medium text-muted-foreground">角色指令</p>
                <pre className="max-h-72 overflow-y-auto whitespace-pre-wrap rounded-lg bg-muted/35 p-3 text-xs leading-5">
                  {detail.value.instructions}
                </pre>
              </div>
            </>
          ) : (
            <div>
              <p className="mb-1 text-xs font-medium text-muted-foreground">成员</p>
              <div className="flex flex-wrap gap-1">
                {detail.value.memberIds.map((id) => (
                  <Badge key={id} variant="secondary" size="sm">
                    {experts.find((expert) => expert.id === id)?.name ?? id}
                  </Badge>
                ))}
              </div>
            </div>
          )}
        </div>
        <DialogFooter>
          {canEdit ? (
            <Button type="button" variant="outline" onClick={onEdit}>
              编辑
            </Button>
          ) : null}
          <Button type="button" variant="ghost" onClick={onClose}>
            关闭
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function Field({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <label className="grid gap-1.5 text-sm">
      <span className="font-medium">{label}</span>
      {children}
    </label>
  );
}
