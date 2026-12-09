/* oxlint-disable t3code/no-untranslated-copy -- local Chinese skills manager labels */
import type {
  ServerProviderSkill,
  SkillDeploymentRecord,
  SkillDeploymentTarget,
  SkillLibraryRecord,
} from "@t3tools/contracts";

export interface SkillsManagerAgent {
  readonly provider: string;
  readonly name: string;
  readonly instanceId: string;
  readonly driverKind: string;
  readonly targets: ReadonlyArray<SkillDeploymentTarget>;
  readonly assignedCount: number;
}

const AGENT_NAMES: Readonly<Record<string, string>> = {
  claude: "Claude",
  antigravity: "Antigravity",
  codex: "ChatGPT/Codex（原生）",
  "magpie-codearts": "CodeArts（Magpie）",
  "magpie-codex": "Codex（Magpie）",
  "magpie-antigravity": "Antigravity（Magpie）",
  "magpie-doubao": "豆包工作（Magpie）",
};

function driverKindForTarget(target: SkillDeploymentTarget): string {
  if (target.driverKind !== undefined && target.driverKind.length > 0) return target.driverKind;
  if (target.provider === "claude") return "claudeAgent";
  if (target.provider === "antigravity") return "antigravity";
  if (target.provider === "codex" || target.provider.startsWith("magpie-")) return "codex";
  return "unknown";
}

function sourceLabelForRecord(record: SkillLibraryRecord): string {
  if (record.sourceType === "market") return record.sourceLabel ?? "skills.sh";
  if (record.sourceType === "created") return "研伴创建";
  if (record.sourceType === "git") return "Git";
  if (record.sourceType === "local-zip") return "本地 ZIP";
  if (record.sourceType === "agent-scan") {
    const labels = [...new Set((record.sourceAgents ?? []).map((source) => source.label))];
    if (labels.length > 1) return `${labels[0]} 等 ${labels.length} 个来源`;
    return labels[0] ?? record.sourceAgentLabel ?? "Agent 扫描";
  }
  return "本地";
}

export function buildSkillsManagerAgents(
  targets: ReadonlyArray<SkillDeploymentTarget>,
  deployments: ReadonlyArray<SkillDeploymentRecord>,
): SkillsManagerAgent[] {
  const byProvider = new Map<string, SkillDeploymentTarget[]>();
  for (const target of targets) {
    const list = byProvider.get(target.provider) ?? [];
    list.push(target);
    byProvider.set(target.provider, list);
  }
  return [...byProvider.entries()]
    .map(([provider, providerTargets]) => ({
      provider,
      name:
        providerTargets.find((target) => target.displayName !== undefined)?.displayName ??
        AGENT_NAMES[provider] ??
        provider,
      instanceId: provider,
      driverKind: driverKindForTarget(providerTargets[0]!),
      targets: providerTargets,
      assignedCount: new Set(
        deployments
          .filter((record) => record.provider === provider)
          .map((record) => record.libraryRecordId),
      ).size,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function chooseAgentTarget(
  agent: SkillsManagerAgent,
  projectId: string | null,
): SkillDeploymentTarget | undefined {
  const available = agent.targets.filter((target) => target.available);
  if (projectId !== null) {
    const project = available.find((target) => target.scope === "project");
    if (project) return project;
  }
  const global = available.filter((target) => target.scope === "global");
  return (
    global.find((target) => target.id.includes(".user.")) ??
    global.find((target) => target.id.includes(".config.")) ??
    global[0]
  );
}

export interface SkillsManagerCard {
  readonly key: string;
  readonly name: string;
  readonly description: string;
  readonly record?: SkillLibraryRecord;
  readonly skill?: ServerProviderSkill;
  readonly unmanaged: boolean;
  readonly fileCount: number;
  readonly sourceLabel: string;
  readonly preset: "Default";
  readonly deployments: Readonly<Record<string, SkillDeploymentRecord | undefined>>;
  readonly tags: ReadonlyArray<string>;
}

export function buildSkillsManagerCards(input: {
  readonly records: ReadonlyArray<SkillLibraryRecord>;
  readonly skills: ReadonlyArray<ServerProviderSkill>;
  readonly deployments: ReadonlyArray<SkillDeploymentRecord>;
}): SkillsManagerCard[] {
  const cards: SkillsManagerCard[] = [];
  const seen = new Set<string>();
  for (const record of input.records) {
    const deployments: Record<string, SkillDeploymentRecord | undefined> = {};
    for (const deployment of input.deployments) {
      if (deployment.libraryRecordId === record.id) deployments[deployment.provider] = deployment;
    }
    cards.push({
      key: `record:${record.id}`,
      name: record.name,
      description: record.description,
      record,
      unmanaged: false,
      fileCount: record.fileCount,
      sourceLabel: sourceLabelForRecord(record),
      preset: "Default",
      deployments,
      tags: record.tags,
    });
    seen.add(record.name.trim().toLowerCase());
  }
  for (const skill of input.skills) {
    const normalized = skill.name.trim().toLowerCase();
    if (seen.has(normalized)) continue;
    const deployments: Record<string, SkillDeploymentRecord | undefined> = {};
    for (const deployment of input.deployments) {
      if (deployment.skillName.trim().toLowerCase() === normalized)
        deployments[deployment.provider] = deployment;
    }
    cards.push({
      key: `skill:${skill.name}`,
      name: skill.displayName ?? skill.name,
      description: skill.shortDescription ?? skill.description ?? skill.path,
      skill,
      unmanaged: true,
      fileCount: 0,
      sourceLabel: "Agent 目录已有（未受管理）",
      preset: "Default",
      deployments,
      tags: [],
    });
  }
  return cards.sort((a, b) => a.name.localeCompare(b.name));
}

export function cardsForScope(
  cards: ReadonlyArray<SkillsManagerCard>,
  provider: string | null,
): SkillsManagerCard[] {
  if (provider === null) return [...cards];
  return cards.filter((card) => card.deployments[provider] !== undefined);
}

export function isSkillGloballyEnabled(
  disabledSkills: ReadonlyArray<string>,
  name: string,
): boolean {
  const lowered = name.trim().toLowerCase();
  return !disabledSkills.some((entry) => entry.trim().toLowerCase() === lowered);
}

export function withGlobalSkillEnabled(
  disabledSkills: ReadonlyArray<string>,
  name: string,
  enabled: boolean,
): string[] {
  const lowered = name.trim().toLowerCase();
  return enabled
    ? disabledSkills.filter((entry) => entry.trim().toLowerCase() !== lowered)
    : [...new Set([...disabledSkills, name])];
}

export function skillStatusLabel(input: {
  readonly globallyEnabled: boolean;
  readonly assigned: boolean;
  readonly unmanaged: boolean;
  readonly hasConflict: boolean;
}): string {
  if (input.unmanaged) return "未受管理";
  if (!input.globallyEnabled) return "全局关闭";
  if (input.hasConflict) return "同步冲突";
  if (!input.assigned) return "未分配";
  return "已同步";
}
