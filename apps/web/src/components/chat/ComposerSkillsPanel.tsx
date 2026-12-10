import type {
  EnvironmentId,
  ProjectId,
  ServerProviderSkill,
  ServerSettings,
  SkillLibraryImportResult,
  SkillLibraryRecord,
  SkillDeploymentRecord,
  ThreadId,
  ThreadToolOverrides,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts";

import { FolderPlusIcon, Settings2Icon } from "lucide-react";
import { useState } from "react";
import { T, useGT } from "gt-react";
import { dedupeProviderSkillsByName } from "@t3tools/client-runtime/providerSkills";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { applyThreadToolOverrides, isSkillDisabled } from "@t3tools/shared/agentTools";
import { useAtomCommand } from "../../state/use-atom-command";
import { useThreadToolOverrides } from "./useThreadToolOverrides";

import {
  MenuCheckboxItem,
  MenuItem,
  MenuSearchInput,
  MenuSeparator,
  MenuSubPopup,
} from "../ui/menu";
import { serverEnvironment } from "../../state/server";

const RECENT_SKILLS_KEY = "t3.skills.recent";

function readRecentSkills(): string[] {
  try {
    const value = globalThis.localStorage?.getItem(RECENT_SKILLS_KEY);
    const parsed: unknown = value ? JSON.parse(value) : [];
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function recordRecentSkill(name: string) {
  try {
    const next = [name, ...readRecentSkills().filter((candidate) => candidate !== name)].slice(
      0,
      20,
    );
    globalThis.localStorage?.setItem(RECENT_SKILLS_KEY, JSON.stringify(next));
  } catch {
    // Recent-use persistence is best effort; the toggle itself remains authoritative.
  }
}

export function ComposerSkillsPanel({
  environmentId,
  projectId,
  skills,
  libraryRecords,
  deploymentRecords,
  agentLabel,
  skillsSupported,
  onAddSkillFolder,
  onManageSkills,
  threadId,
  threadOverrides,
  onSetThreadToolOverrides,
  draftMode = false,
}: {
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly skills: ReadonlyArray<ServerProviderSkill>;
  readonly libraryRecords?: ReadonlyArray<SkillLibraryRecord> | undefined;
  readonly deploymentRecords?: ReadonlyArray<SkillDeploymentRecord> | undefined;
  readonly agentLabel?: string | undefined;
  /** Whether this provider has a real skill discovery/injection seam. */
  readonly skillsSupported?: boolean | undefined;
  readonly onAddSkillFolder?: (() => Promise<SkillLibraryImportResult | null>) | undefined;
  readonly onManageSkills?: (() => void) | undefined;
  readonly threadId?: ThreadId | null;
  readonly threadOverrides?: ThreadToolOverrides | undefined;
  readonly onSetThreadToolOverrides?: ((next: ThreadToolOverrides) => Promise<boolean>) | undefined;
  readonly draftMode?: boolean | undefined;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const [recent, setRecent] = useState<string[]>(readRecentSkills);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId)) as
    | ServerSettings
    | undefined;
  const saveSettings = useAtomCommand(serverEnvironment.updateSettings, {
    reportFailure: false,
  });
  const overrideWriter = useThreadToolOverrides({
    threadId,
    threadOverrides,
    draftMode,
    onSetThreadToolOverrides,
  });
  const resolved = settings ?? DEFAULT_SERVER_SETTINGS;
  const projectOverrides = projectId
    ? (resolved.projectSettingsOverrides?.[projectId]?.disabledSkills ?? {})
    : {};
  const projectSettings = resolveProjectSettings(resolved, projectId).settings;
  const effectiveDisabled = applyThreadToolOverrides(
    projectSettings,
    threadOverrides,
  ).disabledSkills;
  const threadSkillOverrides = threadOverrides?.skills ?? {};
  const normalized = query.trim().toLowerCase();
  const uniqueSkills = dedupeProviderSkillsByName(skills);
  const hiddenByScope = uniqueSkills.filter((skill) =>
    isSkillDisabled(effectiveDisabled, skill.name),
  );
  const visible = (() => {
    const matches = uniqueSkills.filter((skill) => {
      if (isSkillDisabled(effectiveDisabled, skill.name)) return false;
      return normalized.length === 0
        ? true
        : `${skill.name} ${skill.displayName ?? ""} ${skill.description ?? ""} ${skill.shortDescription ?? ""} ${skill.path} ${skill.scope ?? ""}`
            .toLowerCase()
            .includes(normalized);
    });
    const rank = new Map(recent.map((name, index) => [name, index]));
    return [...matches].sort((a, b) => {
      const aRank = rank.get(a.name);
      const bRank = rank.get(b.name);
      if (aRank !== undefined || bRank !== undefined) {
        return (aRank ?? Number.MAX_SAFE_INTEGER) - (bRank ?? Number.MAX_SAFE_INTEGER);
      }
      return a.name.localeCompare(b.name);
    });
  })();

  const isDisabledGlobally = (name: string) => isSkillDisabled(resolved.disabledSkills, name);
  const projectOverride = (name: string): boolean | undefined => {
    const key = Object.keys(projectOverrides).find(
      (candidate) => candidate.toLowerCase() === name.toLowerCase(),
    );
    return key === undefined ? undefined : projectOverrides[key];
  };
  const threadOverride = (name: string): boolean | undefined => {
    const key = Object.keys(threadSkillOverrides).find(
      (candidate) => candidate.toLowerCase() === name.toLowerCase(),
    );
    return key === undefined ? undefined : threadSkillOverrides[key];
  };
  const effective = (skill: ServerProviderSkill) => !isSkillDisabled(effectiveDisabled, skill.name);
  const sourceLabel = (skill: ServerProviderSkill) => {
    if (threadOverride(skill.name) !== undefined) return "任务覆盖";
    if (projectOverride(skill.name) !== undefined) return "项目覆盖";
    if (isDisabledGlobally(skill.name)) return "全局停用";
    return "继承启用";
  };

  const toggle = async (skill: ServerProviderSkill) => {
    setError(null);
    setNotice(null);
    const enabled = effective(skill);
    const nextEnabled = !enabled;
    if (onSetThreadToolOverrides && (threadId || draftMode)) {
      const settingsEnabled = !isSkillDisabled(projectSettings.disabledSkills, skill.name);
      const saved = await overrideWriter.setOne("skills", skill.name, nextEnabled, settingsEnabled);
      if (!saved) {
        setError(gt`任务技能开关保存失败，请重试`);
        return;
      }
    } else if (projectId) {
      const entry = resolved.projectSettingsOverrides?.[projectId];
      const nextOverrides = {
        ...entry?.disabledSkills,
        [skill.name]: !nextEnabled,
      };
      const result = await saveSettings({
        environmentId,
        input: {
          patch: {
            projectSettingsOverrides: {
              ...resolved.projectSettingsOverrides,
              [projectId]: { ...entry, disabledSkills: nextOverrides },
            },
          },
        },
      });
      if (result._tag === "Failure") {
        setError(gt`技能开关保存失败，请重试`);
        return;
      }
    } else {
      const next = nextEnabled
        ? resolved.disabledSkills.filter((name) => name !== skill.name)
        : [...new Set([...resolved.disabledSkills, skill.name])];
      const result = await saveSettings({
        environmentId,
        input: { patch: { disabledSkills: next } },
      });
      if (result._tag === "Failure") {
        setError(gt`技能开关保存失败，请重试`);
        return;
      }
    }
    if (nextEnabled) {
      recordRecentSkill(skill.name);
      setRecent(readRecentSkills());
    }
  };

  const clearThreadOverride = async (skill: ServerProviderSkill) => {
    if (!onSetThreadToolOverrides || (!threadId && !draftMode)) return;
    setError(null);
    setNotice(null);
    const settingsEnabled = !isSkillDisabled(projectSettings.disabledSkills, skill.name);
    if (!(await overrideWriter.setOne("skills", skill.name, settingsEnabled, settingsEnabled))) {
      setError(gt`清除任务覆盖失败，请重试`);
    }
  };

  const clearProjectOverride = async (skill: ServerProviderSkill) => {
    if (!projectId) return;
    setError(null);
    setNotice(null);
    const entry = resolved.projectSettingsOverrides?.[projectId];
    const nextOverrides = { ...entry?.disabledSkills };
    delete nextOverrides[skill.name];
    const result = await saveSettings({
      environmentId,
      input: {
        patch: {
          projectSettingsOverrides: {
            ...resolved.projectSettingsOverrides,
            [projectId]: {
              ...entry,
              ...(Object.keys(nextOverrides).length > 0
                ? { disabledSkills: nextOverrides }
                : { disabledSkills: undefined }),
            },
          },
        },
      },
    });
    if (result._tag === "Failure") setError(gt`清除项目覆盖失败，请重试`);
  };

  return (
    <MenuSubPopup className="w-80 max-w-[calc(100vw-2rem)]">
      <MenuSearchInput
        placeholder={gt`搜索技能`}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {error !== null ? (
        <div className="mx-2 mb-1 rounded-md bg-destructive/10 px-2 py-1.5 text-xs text-destructive">
          {error}
        </div>
      ) : null}
      {notice !== null ? (
        <div className="mx-2 mb-1 rounded-md bg-success/10 px-2 py-1.5 text-xs text-success-foreground">
          {notice}
        </div>
      ) : null}
      <div className="mx-2 mb-1 text-2xs text-muted-foreground">
        <T>已导入</T> {libraryRecords?.length ?? 0} <T>项 · 当前会话可用</T> {visible.length}{" "}
        <T>项</T>
      </div>
      {skills.length === 0 ? (
        <div className="px-2 py-3 text-xs text-muted-foreground">
          {skillsSupported === false
            ? gt`${agentLabel ?? "当前 Agent"} 未接入技能发现/注入；技能库已有 ${libraryRecords?.length ?? 0} 项。请到“管理技能”查看支持范围。`
            : (libraryRecords?.length ?? 0) > 0
              ? gt`当前 Agent 还没有分配可用技能；技能库已有 ${libraryRecords?.length ?? 0} 项，请到“管理技能”分配。`
              : gt`暂无可用技能；技能库为空，请到“管理技能”扫描并导入本机已有技能。`}
        </div>
      ) : visible.length === 0 ? (
        <div className="px-2 py-3 text-xs text-muted-foreground">
          {hiddenByScope.length > 0 ? (
            <T>当前任务没有可用技能，请在技能管理中开启</T>
          ) : (
            <T>没有匹配的技能</T>
          )}
        </div>
      ) : (
        <div className="max-h-80 overflow-y-auto">
          {visible.map((skill) => {
            const enabled = effective(skill);
            const override = projectOverride(skill.name);
            const taskOverride = threadOverride(skill.name);
            return (
              <MenuCheckboxItem
                key={skill.name}
                checked={enabled}
                onClick={() => void toggle(skill)}
                className="items-start"
              >
                <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-3xs font-semibold">
                  {skill.name.slice(0, 2).toUpperCase()}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">
                    {skill.displayName ?? skill.name}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {skill.shortDescription ?? skill.description ?? skill.path}
                  </span>
                  <span className="mt-0.5 block text-2xs text-muted-foreground/80">
                    {skill.scope ?? skill.path} · {sourceLabel(skill)}
                    {enabled ? <T> · 本会话可用</T> : <T> · 本会话停用</T>}
                    {libraryRecords?.some(
                      (record) =>
                        record.contentHash !== "" &&
                        record.name.toLowerCase() === skill.name.toLowerCase(),
                    ) ? (
                      deploymentRecords?.some(
                        (record) => record.skillName.toLowerCase() === skill.name.toLowerCase(),
                      ) ? (
                        <T> · 已导入 · 当前 Agent 可用</T>
                      ) : (
                        <T> · 已导入 · 未分配到当前 Agent</T>
                      )
                    ) : (
                      <T> · 未导入技能库</T>
                    )}
                  </span>
                  {taskOverride !== undefined ? (
                    <button
                      type="button"
                      className="mt-1 text-2xs underline"
                      onClick={(event) => {
                        event.stopPropagation();
                        void clearThreadOverride(skill);
                      }}
                    >
                      <T>清除任务覆盖，恢复继承</T>
                    </button>
                  ) : null}
                  {override !== undefined ? (
                    <button
                      type="button"
                      className="mt-1 text-2xs underline"
                      onClick={(event) => {
                        event.stopPropagation();
                        void clearProjectOverride(skill);
                      }}
                    >
                      <T>清除项目覆盖，恢复继承</T>
                    </button>
                  ) : null}
                </span>
              </MenuCheckboxItem>
            );
          })}
        </div>
      )}
      <MenuSeparator />
      <MenuItem
        disabled={onAddSkillFolder === undefined || importing}
        onClick={() => {
          if (!onAddSkillFolder) return;
          setError(null);
          setNotice(null);
          setImporting(true);
          void onAddSkillFolder().then((result) => {
            setImporting(false);
            if (!result) return;
            if (!result.ok) {
              setError(result.error ?? gt`技能导入失败`);
              return;
            }
            setNotice(
              result.duplicate
                ? gt`「${result.record?.name ?? "技能"}」已在技能库中，已直接复用`
                : gt`已导入「${result.record?.name ?? "技能"}」`,
            );
          });
        }}
      >
        <FolderPlusIcon />
        {onAddSkillFolder === undefined ? (
          <T>从本地导入 SKILL.md（需桌面端）</T>
        ) : (
          <T>从本地导入 SKILL.md</T>
        )}
      </MenuItem>
      <MenuItem disabled={onManageSkills === undefined} onClick={() => onManageSkills?.()}>
        <Settings2Icon />
        <T>管理技能</T>
      </MenuItem>
    </MenuSubPopup>
  );
}
