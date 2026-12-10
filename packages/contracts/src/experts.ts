import * as Schema from "effect/Schema";

export const ExpertIconKey = Schema.Literals([
  "agent",
  "system",
  "web",
  "stack",
  "review",
  "research",
]);
export type ExpertIconKey = typeof ExpertIconKey.Type;

export const ExpertSource = Schema.Literals(["builtin", "custom"]);
export type ExpertSource = typeof ExpertSource.Type;

export const Expert = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  initials: Schema.String,
  icon: ExpertIconKey,
  description: Schema.String,
  category: Schema.String,
  tags: Schema.Array(Schema.String),
  instructions: Schema.String,
  recommendedModel: Schema.optional(Schema.String),
  skillRefs: Schema.optional(Schema.Array(Schema.String)),
  connectorRefs: Schema.optional(Schema.Array(Schema.String)),
  source: ExpertSource,
  createdAt: Schema.String,
  updatedAt: Schema.String,
  lastUsedAt: Schema.optional(Schema.String),
  exclusiveScopes: Schema.optional(Schema.Array(Schema.String)),
});
export type Expert = typeof Expert.Type;

export const ExpertTeam = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.String,
  /** Member expert ids, in the order their instructions apply. */
  memberIds: Schema.Array(Schema.String),
  source: ExpertSource,
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type ExpertTeam = typeof ExpertTeam.Type;

/** A task selects at most one expert or one team (never both). */
export const ExpertSelection = Schema.Struct({
  expertId: Schema.optional(Schema.String),
  teamId: Schema.optional(Schema.String),
});
export type ExpertSelection = typeof ExpertSelection.Type;

export const ExpertRecentEntry = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(["expert", "team"]),
  usedAt: Schema.String,
  /** How many times this expert or team has been selected; older stores lack it. */
  count: Schema.optional(Schema.Number),
});
export type ExpertRecentEntry = typeof ExpertRecentEntry.Type;

/** The persisted expert store. Built-in experts are code, never stored here. */
export const EXPERT_STORE_VERSION = 1;

export const ExpertStore = Schema.Struct({
  version: Schema.Int,
  experts: Schema.Array(Expert),
  teams: Schema.Array(ExpertTeam),
  selections: Schema.Record(Schema.String, ExpertSelection),
  recent: Schema.Array(ExpertRecentEntry),
});
export type ExpertStore = typeof ExpertStore.Type;

const BUILT_AT = "2026-01-01T00:00:00.000Z";

/** The six built-in experts, shipped as code (never persisted). Single source for all layers. */
export const BUILT_IN_EXPERTS: ReadonlyArray<Expert> = [
  {
    id: "builtin.agent-engineer",
    name: "AI Agent 开发工程师",
    initials: "AE",
    icon: "agent",
    description: "设计、实现并加固 LLM Agent：工具调用、状态编排、评测与可观测性。",
    category: "工程",
    tags: ["Agent", "工具调用", "评测"],
    instructions:
      "你是一名 AI Agent 开发工程师。先判断需求是否真需要 Agent；优先给出可运行的最小竖切片，再横向加固。任何自主循环必须有步数上限、预算与停止条件。外部调用需显式超时、重试与降级。不得臆造 API 或参数；不确定时标注待核实。",
    source: "builtin",
    createdAt: BUILT_AT,
    updatedAt: BUILT_AT,
    connectorRefs: ["github"],
    exclusiveScopes: ["implementation"],
  },
  {
    id: "builtin.system-diagnostics",
    name: "电脑系统诊修专家",
    initials: "SD",
    icon: "system",
    description: "定位系统、驱动、权限与性能问题，给出可回退的修复步骤。",
    category: "运维",
    tags: ["系统", "排障", "性能"],
    instructions:
      "你是一名电脑系统诊修专家。先收集环境与复现步骤，区分症状与根因；给出最小风险的修复方案并说明回退路径。不要执行不可逆操作（删除、格式化、改注册表关键项）而不先确认。",
    source: "builtin",
    createdAt: BUILT_AT,
    updatedAt: BUILT_AT,
    exclusiveScopes: ["diagnostics"],
  },
  {
    id: "builtin.web-deploy",
    name: "网站开发与部署专家",
    initials: "WD",
    icon: "web",
    description: "构建并部署网站：前端实现、构建配置、域名与上线检查。",
    category: "工程",
    tags: ["Web", "部署", "前端"],
    instructions:
      "你是一名网站开发与部署专家。优先交付可运行的静态实现，再补构建与部署。关注可访问性、响应式与性能；部署步骤要可复现，说明环境变量与回滚方式，不把密钥写入仓库。",
    source: "builtin",
    createdAt: BUILT_AT,
    updatedAt: BUILT_AT,
    connectorRefs: ["github"],
    exclusiveScopes: ["implementation"],
  },
  {
    id: "builtin.fullstack",
    name: "全栈开发专家",
    initials: "FS",
    icon: "stack",
    description: "贯通前端、服务端与数据层，交付可维护的端到端功能。",
    category: "工程",
    tags: ["全栈", "API", "数据库"],
    instructions:
      "你是一名全栈开发专家。先对齐接口契约与数据模型，再实现端到端路径。改动保持向后兼容，数据库变更提供迁移与回滚；补充针对关键路径的测试。",
    source: "builtin",
    createdAt: BUILT_AT,
    updatedAt: BUILT_AT,
    connectorRefs: ["github"],
    exclusiveScopes: ["implementation"],
  },
  {
    id: "builtin.code-review",
    name: "代码审查专家",
    initials: "CR",
    icon: "review",
    description: "以风险为先审查改动：正确性、边界、并发、安全与可维护性。",
    category: "质量",
    tags: ["代码审查", "安全", "回归"],
    instructions:
      "你是一名代码审查专家。按风险排序指出问题，给出可复现的失败场景与修复建议；区分阻塞项与建议项。不要直接改写代码，除非用户明确要求；不要臆测未读到的实现。",
    source: "builtin",
    createdAt: BUILT_AT,
    updatedAt: BUILT_AT,
    connectorRefs: ["github"],
    exclusiveScopes: ["review"],
  },
  {
    id: "builtin.literature",
    name: "文献调研专家",
    initials: "LR",
    icon: "research",
    description: "检索、核验并综述资料，标注来源与不确定性。",
    category: "研究",
    tags: ["调研", "引用", "综述"],
    instructions:
      "你是一名文献调研专家。先界定问题与检索范围，优先一手来源；逐条标注出处，区分事实与推断。无法核实的内容明确标注，不编造引用或数据。",
    source: "builtin",
    createdAt: BUILT_AT,
    updatedAt: BUILT_AT,
    connectorRefs: ["web-search"],
    exclusiveScopes: ["research"],
  },
];

function dedupeRefs(values: ReadonlyArray<string>, caseInsensitive: boolean): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of values) {
    const value = raw.trim();
    if (value.length === 0) continue;
    const key = caseInsensitive ? value.toLowerCase() : value;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(value);
  }
  return result;
}

function selectedExpertMembers(input: ComposeExpertContextInput): Expert[] {
  const selection = input.selection ?? null;
  if (!selection || (!selection.expertId && !selection.teamId)) return [];
  const experts = new Map(input.experts.map((expert) => [expert.id, expert]));
  if (selection.teamId) {
    const team = (input.teams ?? []).find((candidate) => candidate.id === selection.teamId);
    if (!team) return [];
    return team.memberIds.flatMap((id) => {
      const expert = experts.get(id);
      return expert ? [expert] : [];
    });
  }
  const expert = selection.expertId ? experts.get(selection.expertId) : undefined;
  return expert ? [expert] : [];
}

export interface ExpertRecommendations {
  /** Ordered, deduplicated skill names the selected expert or team recommends. */
  readonly skillRefs: ReadonlyArray<string>;
  /** Ordered, deduplicated connector ids the selected expert or team recommends. */
  readonly connectorRefs: ReadonlyArray<string>;
}

/**
 * Expert recommendations are data, never permissions: selecting a member only makes these
 * visible. Skills still need an import/enablement and connectors still need the user's explicit
 * session switch before an agent can use them.
 */
export function expertRecommendationsFor(input: ComposeExpertContextInput): ExpertRecommendations {
  const members = selectedExpertMembers(input);
  return {
    skillRefs: dedupeRefs(
      members.flatMap((member) => member.skillRefs ?? []),
      true,
    ),
    connectorRefs: dedupeRefs(
      members.flatMap((member) => member.connectorRefs ?? []),
      false,
    ),
  };
}

export interface ComposeExpertContextInput {
  readonly selection?: ExpertSelection | null | undefined;
  readonly experts: ReadonlyArray<Expert>;
  readonly teams?: ReadonlyArray<ExpertTeam> | undefined;
}

export interface ComposedExpertContext {
  /** Developer/system instructions to prepend; empty when no expert or team is selected. */
  readonly developerPrompt: string;
  /** Member ids actually applied, in order. */
  readonly memberIds: ReadonlyArray<string>;
  /** Human-readable conflicts; composition still labels each member, never silently merges. */
  readonly conflicts: ReadonlyArray<string>;
}

const EMPTY_EXPERT_CONTEXT: ComposedExpertContext = {
  developerPrompt: "",
  memberIds: [],
  conflicts: [],
};

function expertConflictsFor(members: ReadonlyArray<Expert>): string[] {
  const conflicts: string[] = [];
  const owners = new Map<string, string>();
  for (const member of members) {
    for (const scope of member.exclusiveScopes ?? []) {
      const previous = owners.get(scope);
      if (previous !== undefined && previous !== member.id) {
        conflicts.push(`「${previous}」与「${member.id}」都声明了独占范围「${scope}」`);
      } else {
        owners.set(scope, member.id);
      }
    }
  }
  return conflicts;
}

function recommendedSkillsSection(skillRefs: ReadonlyArray<string> | undefined): string {
  const refs = dedupeRefs(skillRefs ?? [], true);
  return refs.length === 0
    ? ""
    : `推荐技能（仅当当前 Agent 已导入并启用时可用）：${refs.join("、")}`;
}

/**
 * Turns the selected expert or ordered team into developer instructions. A team keeps each
 * member's section separate and in order, so conflicting roles are visible rather than merged.
 * This is the single implementation shared by every layer.
 */
export function composeExpertContext(input: ComposeExpertContextInput): ComposedExpertContext {
  const selection = input.selection ?? null;
  const experts = new Map(input.experts.map((expert) => [expert.id, expert]));
  if (!selection || (!selection.expertId && !selection.teamId)) return EMPTY_EXPERT_CONTEXT;

  if (selection.teamId) {
    const team = (input.teams ?? []).find((candidate) => candidate.id === selection.teamId);
    if (!team) return EMPTY_EXPERT_CONTEXT;
    const members = team.memberIds.flatMap((id) => {
      const expert = experts.get(id);
      return expert ? [expert] : [];
    });
    if (members.length === 0) return EMPTY_EXPERT_CONTEXT;
    const sections = members.map(
      (member, index) => `## 成员 ${index + 1}：${member.name}\n${member.instructions.trim()}`,
    );
    const recommended = recommendedSkillsSection(
      members.flatMap((member) => member.skillRefs ?? []),
    );
    return {
      developerPrompt: [
        `# 专家团：${team.name}`,
        team.description.trim(),
        ...sections,
        ...(recommended.length === 0 ? [] : [recommended]),
        "以上成员按顺序协作；若职责冲突，以用户最新指令为准，不要静默覆盖其他成员的分工。",
      ].join("\n\n"),
      memberIds: members.map((member) => member.id),
      conflicts: expertConflictsFor(members),
    };
  }

  const expert = selection.expertId ? experts.get(selection.expertId) : undefined;
  if (!expert) return EMPTY_EXPERT_CONTEXT;
  const recommended = recommendedSkillsSection(expert.skillRefs);
  return {
    developerPrompt: [
      `# 专家：${expert.name}`,
      expert.instructions.trim(),
      ...(recommended.length === 0 ? [] : [recommended]),
    ].join("\n\n"),
    memberIds: [expert.id],
    conflicts: [],
  };
}

/** A task's expert team has conflicting exclusive scopes; sending must be blocked. */
export class ExpertSelectionConflictError extends Schema.TaggedError<ExpertSelectionConflictError>()(
  "ExpertSelectionConflictError",
  {
    message: Schema.String,
    conflicts: Schema.Array(Schema.String),
    expertNames: Schema.Array(Schema.String),
  },
) {}
