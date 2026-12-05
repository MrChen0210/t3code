/* oxlint-disable t3code/no-untranslated-copy -- local Chinese skills manager copy */
import type {
  EnvironmentId,
  ProjectId,
  ServerProviderSkill,
  ServerSettings,
  SkillLibraryDetail,
  SkillLibraryRecord,
  SkillDeploymentRecord,
  ThreadId,
  ThreadToolOverrides,
} from "@t3tools/contracts";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts";
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import {
  applyThreadToolOverrides,
  isSkillDisabled,
  withThreadToolOverride,
} from "@t3tools/shared/agentTools";
import { useState } from "react";
import { useAtomCommand } from "../../state/use-atom-command";
import { serverEnvironment } from "../../state/server";
import {
  skillDeploy,
  skillDeploymentRecordsQuery,
  skillDeploymentTargetsQuery,
  skillLibraryDelete,
  skillLibraryDetail,
  skillUndeploy,
} from "../../state/skillDeployment";
import { skillLibraryQuery } from "../../state/skillLibrary";
import { Button } from "../ui/button";
import { Dialog, DialogFooter, DialogHeader, DialogPopup, DialogTitle } from "../ui/dialog";

type Filter = "all" | "installed" | "recent";
const RECENT_SKILLS_KEY = "t3.skills.recent";

function readRecentSkills(): string[] {
  try {
    const parsed: unknown = JSON.parse(globalThis.localStorage?.getItem(RECENT_SKILLS_KEY) ?? "[]");
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

interface ManagerItem {
  readonly key: string;
  readonly name: string;
  readonly description: string;
  readonly path: string;
  readonly tags: ReadonlyArray<string>;
  readonly skill?: ServerProviderSkill;
  readonly record?: SkillLibraryRecord;
}

export function ComposerSkillsPage({
  open,
  onOpenChange,
  environmentId,
  projectId,
  threadId,
  threadOverrides,
  onSetThreadToolOverrides,
  skills,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly threadId: ThreadId | null;
  readonly threadOverrides: ThreadToolOverrides | undefined;
  readonly onSetThreadToolOverrides: ((next: ThreadToolOverrides) => Promise<boolean>) | undefined;
  readonly skills: ReadonlyArray<ServerProviderSkill>;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [recentSkills] = useState(readRecentSkills);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [detail, setDetail] = useState<SkillLibraryDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<SkillLibraryRecord | null>(null);
  const [selectedTargetId, setSelectedTargetId] = useState("");
  const [tagFilter, setTagFilter] = useState("all");
  const [sourceFilter, setSourceFilter] = useState("all");
  const [targetFilter, setTargetFilter] = useState("all");
  const [cancelTarget, setCancelTarget] = useState<{
    record: SkillLibraryRecord;
    deployment: SkillDeploymentRecord;
  } | null>(null);
  const settings = useAtomValue(serverEnvironment.settingsValueAtom(environmentId)) as
    | ServerSettings
    | undefined;
  const libraryAtom = skillLibraryQuery({ environmentId, input: {} });
  const targetsAtom = skillDeploymentTargetsQuery({ environmentId, input: {} });
  const recordsAtom = skillDeploymentRecordsQuery({ environmentId, input: {} });
  const libraryResult = useAtomValue(libraryAtom);
  const targetsResult = useAtomValue(targetsAtom);
  const recordsResult = useAtomValue(recordsAtom);
  const library = AsyncResult.getOrElse(libraryResult, () => null);
  const targets = AsyncResult.getOrElse(targetsResult, () => null)?.targets ?? [];
  const deployments = AsyncResult.getOrElse(recordsResult, () => null)?.records ?? [];
  const refreshLibrary = useAtomRefresh(libraryAtom);
  const refreshTargets = useAtomRefresh(targetsAtom);
  const refreshDeployments = useAtomRefresh(recordsAtom);
  const loadDetail = useAtomCommand(skillLibraryDetail, { reportFailure: false });
  const deleteLibrary = useAtomCommand(skillLibraryDelete, { reportFailure: false });
  const deploySkill = useAtomCommand(skillDeploy, { reportFailure: false });
  const cancelDeployment = useAtomCommand(skillUndeploy, { reportFailure: false });
  const saveSettings = useAtomCommand(serverEnvironment.updateSettings, { reportFailure: false });
  const resolved = settings ?? DEFAULT_SERVER_SETTINGS;
  const projectSettings = resolveProjectSettings(resolved, projectId).settings;
  const effective = applyThreadToolOverrides(projectSettings, threadOverrides);
  const records = library?.records ?? [];
  const projectDisabled = projectId
    ? (resolved.projectSettingsOverrides?.[projectId]?.disabledSkills ?? {})
    : {};
  const items: ManagerItem[] = [];
  const seen = new Set<string>();
  for (const record of records) {
    const skill = skills.find(
      (candidate) => candidate.name.toLowerCase() === record.name.toLowerCase(),
    );
    if (skill) {
      items.push({
        key: `installed:${skill.name}`,
        name: record.name,
        description: record.description,
        path: skill.path,
        tags: record.tags,
        skill,
        record,
      });
      seen.add(skill.name.toLowerCase());
    } else {
      items.push({
        key: `library:${record.id}`,
        name: record.name,
        description: record.description,
        path: record.sourcePath,
        tags: record.tags,
        record,
      });
    }
  }
  for (const skill of skills) {
    if (seen.has(skill.name.toLowerCase())) continue;
    items.push({
      key: `installed:${skill.name}`,
      name: skill.displayName ?? skill.name,
      description: skill.shortDescription ?? skill.description ?? "",
      path: skill.path,
      tags: [],
      skill,
    });
  }
  const normalized = query.trim().toLowerCase();
  const visible = items.filter((item) => {
    if (filter === "installed" && !item.skill) return false;
    if (filter === "recent" && !recentSkills.includes(item.name)) return false;
    if (
      normalized.length > 0 &&
      !`${item.name} ${item.description} ${item.tags.join(" ")} ${item.path}`
        .toLowerCase()
        .includes(normalized)
    )
      return false;
    return true;
  });
  const selected = items.find((item) => item.key === selectedKey) ?? visible[0] ?? null;
  const deploymentFor = (record?: SkillLibraryRecord) =>
    record ? deployments.find((candidate) => candidate.libraryRecordId === record.id) : undefined;
  const isDisabled = (name: string) => isSkillDisabled(effective.disabledSkills, name);
  const sourceLabel = (name: string) => {
    if (
      threadId &&
      Object.keys(threadOverrides?.skills ?? {}).some(
        (key) => key.toLowerCase() === name.toLowerCase(),
      )
    )
      return "任务覆盖";
    if (Object.keys(projectDisabled).some((key) => key.toLowerCase() === name.toLowerCase()))
      return "项目覆盖";
    if (isSkillDisabled(resolved.disabledSkills, name)) return "全局停用";
    return "继承启用";
  };

  const openDetail = async (item: ManagerItem) => {
    setSelectedKey(item.key);
    setDetail(null);
    if (!item.record) return;
    const result = await loadDetail({ environmentId, input: { id: item.record.id } });
    if (result._tag === "Failure") setError("详情加载失败");
    else if (result.value.ok && result.value.detail) setDetail(result.value.detail);
    else setError(result.value.error ?? "详情加载失败");
  };

  const updateGlobal = async (item: ManagerItem, enabled: boolean) => {
    const next = enabled
      ? resolved.disabledSkills.filter((name) => name.toLowerCase() !== item.name.toLowerCase())
      : [...new Set([...resolved.disabledSkills, item.name])];
    const result = await saveSettings({
      environmentId,
      input: { patch: { disabledSkills: next } },
    });
    if (result._tag === "Failure") setError("全局技能开关保存失败");
  };
  const updateProject = async (item: ManagerItem, enabled: boolean) => {
    if (!projectId) return;
    const entry = resolved.projectSettingsOverrides?.[projectId];
    const result = await saveSettings({
      environmentId,
      input: {
        patch: {
          projectSettingsOverrides: {
            ...resolved.projectSettingsOverrides,
            [projectId]: {
              ...entry,
              disabledSkills: { ...entry?.disabledSkills, [item.name]: !enabled },
            },
          },
        },
      },
    });
    if (result._tag === "Failure") setError("项目技能开关保存失败");
  };
  const updateThread = async (item: ManagerItem, enabled: boolean) => {
    if (!threadId || !onSetThreadToolOverrides) return;
    const next = withThreadToolOverride(
      threadOverrides,
      "skills",
      item.name,
      enabled,
      !isSkillDisabled(projectSettings.disabledSkills, item.name),
    );
    if (!(await onSetThreadToolOverrides(next))) setError("任务技能开关保存失败");
  };
  const clearThread = async (item: ManagerItem) => {
    if (!threadId || !onSetThreadToolOverrides) return;
    const settingsEnabled = !isSkillDisabled(projectSettings.disabledSkills, item.name);
    const next = withThreadToolOverride(
      threadOverrides,
      "skills",
      item.name,
      settingsEnabled,
      settingsEnabled,
    );
    if (!(await onSetThreadToolOverrides(next))) setError("清除任务覆盖失败");
  };
  const deploy = async (record: SkillLibraryRecord) => {
    if (!selectedTargetId) return;
    setError(null);
    const result = await deploySkill({
      environmentId,
      input: { libraryRecordId: record.id, targetId: selectedTargetId },
    });
    if (result._tag === "Failure") setError("部署失败");
    else if (!result.value.ok) setError(result.value.error ?? "部署失败");
    else {
      refreshDeployments();
      refreshLibrary();
      setSelectedTargetId("");
    }
  };
  const removeDeployment = async () => {
    if (!cancelTarget) return;
    setError(null);
    const result = await cancelDeployment({
      environmentId,
      input: { deploymentId: cancelTarget.deployment.id },
    });
    if (result._tag === "Failure" || (result._tag === "Success" && result.value.ok === false)) {
      setError(result._tag === "Success" ? (result.value.error ?? "取消部署失败") : "取消部署失败");
      return;
    }
    setCancelTarget(null);
    refreshDeployments();
    refreshLibrary();
  };
  const remove = async () => {
    if (!deleteTarget) return;
    setError(null);
    const result = await deleteLibrary({ environmentId, input: { id: deleteTarget.id } });
    if (result._tag === "Failure" || (result._tag === "Success" && result.value.ok === false)) {
      setError(result._tag === "Success" ? (result.value.error ?? "删除失败") : "删除失败");
      return;
    }
    setDeleteTarget(null);
    setDetail(null);
    refreshLibrary();
    refreshDeployments();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-h-[90vh] w-[min(72rem,calc(100vw-2rem))] max-w-none overflow-hidden">
        <DialogHeader>
          <DialogTitle>技能管理</DialogTitle>
        </DialogHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-hidden">
          <div className="flex flex-wrap items-center gap-2">
            <input
              className="h-8 min-w-48 flex-1 rounded-md border border-border bg-background px-2 text-sm"
              placeholder="搜索技能"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
            {(["all", "installed", "recent"] as const).map((id) => (
              <button
                key={id}
                type="button"
                className={`rounded px-2 py-1 text-xs ${filter === id ? "bg-accent font-medium" : "text-muted-foreground"}`}
                onClick={() => setFilter(id)}
              >
                {id === "all" ? "全部" : id === "installed" ? "已安装" : "最近使用"}
              </button>
            ))}
            <select
              className="h-8 rounded border bg-background px-2 text-xs"
              value={tagFilter}
              onChange={(event) => setTagFilter(event.target.value)}
            >
              <option value="all">全部标签</option>
              {[...new Set(items.flatMap((item) => item.tags))].sort().map((tag) => (
                <option key={tag} value={tag}>
                  {tag}
                </option>
              ))}
            </select>
            <select
              className="h-8 rounded border bg-background px-2 text-xs"
              value={sourceFilter}
              onChange={(event) => setSourceFilter(event.target.value)}
            >
              <option value="all">全部来源</option>
              <option value="installed">已安装</option>
              <option value="library">中央库</option>
            </select>
            <select
              className="h-8 rounded border bg-background px-2 text-xs"
              value={targetFilter}
              onChange={(event) => setTargetFilter(event.target.value)}
            >
              <option value="all">全部部署目标</option>
              {targets.map((target) => (
                <option key={target.id} value={target.id}>
                  {target.id}
                </option>
              ))}
            </select>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                refreshLibrary();
                refreshTargets();
                refreshDeployments();
              }}
            >
              刷新
            </Button>
          </div>
          {error !== null ? (
            <div className="rounded border border-destructive/30 bg-destructive/10 px-2 py-1 text-xs text-destructive">
              {error}
            </div>
          ) : null}
          <div className="grid min-h-0 flex-1 gap-3 overflow-hidden sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
            <div className="min-h-0 overflow-y-auto rounded border border-border/60 p-2">
              {visible.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">没有匹配的技能</p>
              ) : (
                visible.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    className={`mb-1 block w-full rounded px-2 py-2 text-left text-xs ${selected?.key === item.key ? "bg-accent" : "hover:bg-accent/40"}`}
                    onClick={() => void openDetail(item)}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate font-medium">{item.name}</span>
                      <span className="shrink-0 text-2xs text-muted-foreground">
                        {item.skill ? "已安装" : "中央库"}
                      </span>
                    </span>
                    <span className="mt-0.5 line-clamp-1 text-muted-foreground">
                      {item.description}
                    </span>
                    <span className="mt-0.5 block truncate text-2xs text-muted-foreground/80">
                      {item.path}
                    </span>
                  </button>
                ))
              )}
            </div>
            <div className="min-h-0 overflow-y-auto rounded border border-border/60 p-3 text-xs">
              {selected === null ? (
                <p className="text-muted-foreground">请选择技能查看详情</p>
              ) : (
                <>
                  <h3 className="text-sm font-medium">{selected.name}</h3>
                  <p className="mt-1 text-muted-foreground">{selected.description}</p>
                  <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-2 gap-y-1">
                    <dt className="text-muted-foreground">来源</dt>
                    <dd>{selected.skill ? (selected.skill.scope ?? "provider") : "中央库"}</dd>
                    <dt className="text-muted-foreground">路径</dt>
                    <dd className="break-all">{selected.path}</dd>
                    <dt className="text-muted-foreground">有效状态</dt>
                    <dd>
                      {selected.skill
                        ? `${isDisabled(selected.name) ? "停用" : "启用"}（${sourceLabel(selected.name)}）`
                        : "未部署，不可启停"}
                    </dd>
                    {selected.record ? (
                      <>
                        <dt className="text-muted-foreground">哈希</dt>
                        <dd className="break-all">{selected.record.contentHash}</dd>
                        <dt className="text-muted-foreground">文件/大小</dt>
                        <dd>
                          {selected.record.fileCount} 个 / {selected.record.totalBytes} 字节
                        </dd>
                      </>
                    ) : null}
                  </dl>
                  {selected.skill ? (
                    <div className="mt-3 flex flex-wrap gap-1">
                      <Button
                        type="button"
                        size="xs"
                        variant={isDisabled(selected.name) ? "secondary" : "ghost"}
                        onClick={() => void updateGlobal(selected, false)}
                      >
                        全局停用
                      </Button>
                      <Button
                        type="button"
                        size="xs"
                        variant="ghost"
                        onClick={() => void updateGlobal(selected, true)}
                      >
                        全局启用
                      </Button>
                      {projectId ? (
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          onClick={() => void updateProject(selected, !isDisabled(selected.name))}
                        >
                          切换项目
                        </Button>
                      ) : null}
                      {threadId ? (
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          onClick={() => void updateThread(selected, !isDisabled(selected.name))}
                        >
                          切换任务
                        </Button>
                      ) : null}
                      {threadId ? (
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          onClick={() => void clearThread(selected)}
                        >
                          清除任务覆盖
                        </Button>
                      ) : null}
                    </div>
                  ) : null}
                  {selected.record ? (
                    <div className="mt-3 space-y-2">
                      <div className="rounded bg-muted/40 p-2">
                        部署状态：
                        {deploymentFor(selected.record)
                          ? `已部署（${deploymentFor(selected.record)!.method}，${deploymentFor(selected.record)!.targetId}）`
                          : "未部署"}
                      </div>
                      {!deploymentFor(selected.record) ? (
                        <div className="flex gap-2">
                          <select
                            className="h-8 flex-1 rounded border bg-background px-2"
                            value={selectedTargetId}
                            onChange={(event) => setSelectedTargetId(event.target.value)}
                          >
                            <option value="">选择部署目标</option>
                            {targets.map((target) => (
                              <option
                                key={target.id}
                                value={target.id}
                                disabled={!target.available}
                              >
                                {target.id}（{target.available ? "可用" : target.reason}）
                              </option>
                            ))}
                          </select>
                          <Button
                            type="button"
                            size="sm"
                            disabled={!selectedTargetId}
                            onClick={() => void deploy(selected.record!)}
                          >
                            部署
                          </Button>
                        </div>
                      ) : null}
                      <Button
                        type="button"
                        variant="destructive"
                        size="sm"
                        onClick={() => setDeleteTarget(selected.record!)}
                      >
                        删除中央库记录
                      </Button>
                      {detail ? (
                        <pre className="mt-2 max-h-48 overflow-auto whitespace-pre-wrap rounded bg-muted/30 p-2 text-2xs">
                          {detail.preview}
                          {detail.previewTruncated ? "\n…（预览已截断）" : ""}
                        </pre>
                      ) : (
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          onClick={() => void openDetail(selected)}
                        >
                          预览 SKILL.md
                        </Button>
                      )}
                    </div>
                  ) : null}
                </>
              )}
            </div>
          </div>
          {cancelTarget ? (
            <div className="rounded border border-warning/30 bg-warning/10 p-2 text-xs">
              确认取消部署「{cancelTarget.record.name}」到 {cancelTarget.deployment.targetId}（
              {cancelTarget.deployment.provider}/{cancelTarget.deployment.scope}
              ）？只移除部署目标中的链接或副本，不删除中央库受管副本与原始导入源。
              <div className="mt-2 flex gap-2">
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={() => void removeDeployment()}
                >
                  确认取消部署
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setCancelTarget(null)}
                >
                  取消
                </Button>
              </div>
            </div>
          ) : null}
          {deleteTarget ? (
            <div className="rounded border border-destructive/30 bg-destructive/10 p-2 text-xs">
              确认删除「{deleteTarget.name}」？只删除中央库受管副本与记录，不删除原始导入源。
              <div className="mt-2 flex gap-2">
                <Button type="button" variant="destructive" size="sm" onClick={() => void remove()}>
                  确认删除
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setDeleteTarget(null)}
                >
                  取消
                </Button>
              </div>
            </div>
          ) : null}
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            关闭
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
