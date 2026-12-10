/* oxlint-disable t3code/no-untranslated-copy -- local Chinese skill install dialog copy */
import type {
  EnvironmentId,
  ProjectId,
  SkillInstallPreview,
  SkillInstallSource,
  SkillLibraryRecord,
  SkillMarketItem,
} from "@t3tools/contracts";
import { LoaderCircleIcon, PackageOpenIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { useAtomCommand } from "../../state/use-atom-command";
import { skillDeploy } from "../../state/skillDeployment";
import { skillLibraryInstall, skillLibraryScan } from "../../state/skillLibrary";
import { chooseAgentTarget, type SkillsManagerAgent } from "../chat/skillsManagerLogic";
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

export interface SkillInstallTarget {
  readonly key: string;
  readonly source: SkillInstallSource;
  readonly title: string;
  readonly item?: SkillMarketItem | undefined;
}

function formatInstalls(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return String(value);
}

export function SkillInstallDialog({
  open,
  onOpenChange,
  environmentId,
  projectId,
  agents,
  records,
  target,
  onInstalled,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly agents: ReadonlyArray<SkillsManagerAgent>;
  readonly records: ReadonlyArray<SkillLibraryRecord>;
  readonly target: SkillInstallTarget | null;
  readonly onInstalled: () => void;
}) {
  const scan = useAtomCommand(skillLibraryScan, { reportFailure: false });
  const install = useAtomCommand(skillLibraryInstall, { reportFailure: false });
  const deploy = useAtomCommand(skillDeploy, { reportFailure: false });
  const [preview, setPreview] = useState<SkillInstallPreview | null>(null);
  const [scanning, setScanning] = useState(open && target !== null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflictPolicy, setConflictPolicy] = useState<"keep" | "replace" | "rename">("keep");
  const [renameTo, setRenameTo] = useState("");
  const [selectedAgents, setSelectedAgents] = useState<ReadonlySet<string>>(new Set());

  const runScan = async () => {
    if (target === null) return;
    setScanning(true);
    setError(null);
    setPreview(null);
    setSelectedAgents(new Set());
    const result = await scan({ environmentId, input: { source: target.source } });
    setScanning(false);
    if (result._tag === "Failure") {
      setError("扫描技能失败，请重试。");
      return;
    }
    if (!result.value.ok || !result.value.preview) {
      setError(result.value.error ?? "扫描技能失败。");
      return;
    }
    setPreview(result.value.preview);
    setConflictPolicy(result.value.preview.nameConflictRecordId ? "keep" : "keep");
    setRenameTo(
      result.value.preview.nameConflictName ? `${result.value.preview.nameConflictName}-2` : "",
    );
  };

  /* oxlint-disable t3code/no-unreasoned-state-sync, react/exhaustive-effect-dependencies, react/set-state-in-effect -- opening the dialog starts a server-side scan */
  useEffect(() => {
    if (!open || target === null) return;
    void runScan();
    // The scan is deliberately tied to the target selected in the market.
  }, [open, target?.key]);
  /* oxlint-enable t3code/no-unreasoned-state-sync, react/exhaustive-effect-dependencies, react/set-state-in-effect */

  const installNow = async () => {
    if (preview === null) return;
    setBusy(true);
    setError(null);
    const result = await install({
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
    for (const provider of selectedAgents) {
      const agent = agents.find((candidate) => candidate.provider === provider);
      const deploymentTarget = agent ? chooseAgentTarget(agent, projectId) : undefined;
      if (!agent || !deploymentTarget) continue;
      await deploy({
        environmentId,
        input: { libraryRecordId: record.id, targetId: deploymentTarget.id },
      });
    }
    setBusy(false);
    setPreview(null);
    onInstalled();
    onOpenChange(false);
  };

  const installed = target?.item
    ? records.some(
        (record) =>
          record.name.trim().toLowerCase() === target.item!.name.trim().toLowerCase() &&
          record.sourceType === "market",
      )
    : false;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-h-[88vh] w-[min(52rem,calc(100vw-2rem))] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {scanning
              ? "正在准备安装"
              : installed || preview?.duplicate
                ? "技能已安装"
                : "确认安装技能"}
          </DialogTitle>
          <DialogDescription>
            {scanning
              ? `正在获取「${target?.title ?? "技能"}」的文件并校验内容，请稍候…`
              : "请确认技能信息与分配 Agent。"}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 px-6 pb-2">
          {scanning ? (
            <div className="flex min-h-44 flex-col items-center justify-center gap-3 rounded-xl border border-border/60 bg-muted/20">
              <LoaderCircleIcon className="size-7 animate-spin text-muted-foreground" />
              <p className="text-sm text-muted-foreground">正在拉取技能包并扫描文件…</p>
              <p className="text-2xs text-muted-foreground/70">
                大型仓库可能需要几十秒，请勿关闭窗口
              </p>
            </div>
          ) : null}

          {!scanning && preview === null && error === null ? (
            <div className="flex min-h-32 flex-col items-center justify-center gap-2 text-sm text-muted-foreground">
              <PackageOpenIcon className="size-7" />
              等待技能信息…
            </div>
          ) : null}

          {error !== null ? (
            <div className="space-y-2 rounded-lg border border-destructive/30 bg-destructive/8 p-3 text-sm text-destructive">
              <p role="alert">{error}</p>
              <Button type="button" size="sm" variant="outline" onClick={() => void runScan()}>
                重试
              </Button>
            </div>
          ) : null}

          {preview !== null ? (
            <>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold">{preview.name}</p>
                  <p className="mt-1 text-xs text-muted-foreground">{preview.description}</p>
                </div>
                <Badge variant={preview.duplicate ? "success" : "outline"}>
                  {preview.duplicate ? "已安装" : "待安装"}
                </Badge>
              </div>
              <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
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
              {target?.item ? (
                <p className="text-2xs text-muted-foreground">
                  安装量 {formatInstalls(target.item.installs)} · 来源 @{target.item.source}
                </p>
              ) : null}
              {preview.warnings.length > 0 ? (
                <ul className="space-y-1 rounded-md border border-warning/30 bg-warning/8 p-2 text-xs">
                  {preview.warnings.map((warning) => (
                    <li key={warning}>⚠ {warning}</li>
                  ))}
                </ul>
              ) : null}
              {preview.nameConflictRecordId ? (
                <div className="rounded-md border border-warning/30 bg-warning/8 p-2 text-xs">
                  <p>已存在同名技能「{preview.nameConflictName}」，请选择处理方式：</p>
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

              <div className="rounded-lg border border-border/70 p-3">
                <p className="text-xs font-medium">分配给 Agent（默认安装到研伴）</p>
                <div className="mt-2 flex flex-wrap gap-x-4 gap-y-2">
                  <label className="flex items-center gap-2 text-xs">
                    <input type="checkbox" checked disabled aria-label="研伴" />
                    <span>研伴</span>
                    <span className="text-muted-foreground">（技能库）</span>
                  </label>
                  {agents.map((agent) => {
                    const deploymentTarget = chooseAgentTarget(agent, projectId);
                    return (
                      <label
                        key={agent.provider}
                        className={`flex items-center gap-2 text-xs ${deploymentTarget ? "" : "text-muted-foreground"}`}
                      >
                        <input
                          type="checkbox"
                          disabled={!deploymentTarget}
                          checked={selectedAgents.has(agent.provider)}
                          onChange={(event) => {
                            const next = new Set(selectedAgents);
                            if (event.target.checked) next.add(agent.provider);
                            else next.delete(agent.provider);
                            setSelectedAgents(next);
                          }}
                        />
                        {agent.name}
                        {deploymentTarget ? "" : "（无可用目标）"}
                      </label>
                    );
                  })}
                </div>
              </div>
            </>
          ) : null}
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            取消
          </Button>
          <Button
            type="button"
            onClick={() => void installNow()}
            disabled={
              busy ||
              preview === null ||
              installed ||
              preview.duplicate ||
              (preview.nameConflictRecordId !== undefined && conflictPolicy === "keep")
            }
          >
            {busy ? "安装中…" : installed || preview?.duplicate ? "已安装" : "确认安装"}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
