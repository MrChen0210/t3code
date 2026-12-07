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
  readonly icon: "claude" | "antigravity";
  readonly targets: ReadonlyArray<SkillDeploymentTarget>;
  readonly assignedCount: number;
}

const AGENT_NAMES: Readonly<Record<string, string>> = {
  claude: "Claude",
  antigravity: "Antigravity",
};

const AGENT_ICONS: Readonly<Record<string, SkillsManagerAgent["icon"]>> = {
  claude: "claude",
  antigravity: "antigravity",
};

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
    .filter(([provider]) => AGENT_NAMES[provider] !== undefined)
    .map(([provider, providerTargets]) => ({
      provider,
      name: AGENT_NAMES[provider]!,
      icon: AGENT_ICONS[provider]!,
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
      sourceLabel:
        record.sourceType === "market"
          ? (record.sourceLabel ?? "skills.sh")
          : record.sourceType === "git"
            ? "Git"
            : record.sourceType === "local-zip"
              ? "本地 ZIP"
              : "本地",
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
