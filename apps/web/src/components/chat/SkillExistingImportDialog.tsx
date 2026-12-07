/* oxlint-disable t3code/no-untranslated-copy -- local Chinese skills import dialog copy */
import type {
  SkillExistingCandidate,
  SkillExistingImportSelection,
  SkillExistingScanResult,
} from "@t3tools/contracts";
import { useState } from "react";
import { Button } from "../ui/button";
import { Dialog, DialogFooter, DialogHeader, DialogPopup, DialogTitle } from "../ui/dialog";

export function SkillExistingImportDialog({
  open,
  onOpenChange,
  scan,
  busy,
  onImport,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly scan: SkillExistingScanResult | null;
  readonly busy: boolean;
  readonly onImport: (selections: ReadonlyArray<SkillExistingImportSelection>) => Promise<boolean>;
}) {
  const candidates = scan?.candidates ?? [];
  const importable = candidates.filter((candidate) => candidate.status !== "name-conflict");
  const [selected, setSelected] = useState<ReadonlySet<string>>(
    () => new Set(importable.map((candidate) => candidate.key)),
  );
  const [policies, setPolicies] = useState<Readonly<Record<string, "keep" | "replace" | "rename">>>(
    {},
  );

  const toggle = (key: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };
  const policyFor = (candidate: SkillExistingCandidate) => policies[candidate.key] ?? "keep";

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>导入本机已有技能</DialogTitle>
        </DialogHeader>
        <div className="space-y-2 px-1 pb-2">
          <p className="text-xs text-muted-foreground">
            扫描只读取技能名称、简介、文件清单和哈希，不执行任何脚本。同名不同内容必须明确选择保留、替换或改名；不会静默覆盖原目录。
          </p>
          {candidates.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">
              没有发现可导入的本机技能。
            </p>
          ) : (
            <div className="max-h-[55vh] space-y-2 overflow-y-auto pr-1">
              {candidates.map((candidate) => {
                const checked = selected.has(candidate.key);
                return (
                  <div
                    key={candidate.key}
                    className="rounded-md border border-border/70 bg-card p-2.5 text-xs"
                  >
                    <div className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={checked}
                        onChange={() => toggle(candidate.key)}
                        aria-label={`选择 ${candidate.name}`}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-medium">{candidate.name}</span>
                          <span className="rounded border border-border px-1 text-2xs text-muted-foreground">
                            {candidate.status === "new"
                              ? "新技能"
                              : candidate.status === "duplicate"
                                ? "已在库中（可补充分配）"
                                : "同名冲突"}
                          </span>
                          <span className="text-2xs text-muted-foreground">
                            {candidate.fileCount} 文件
                            {candidate.scriptCount > 0
                              ? ` · ${candidate.scriptCount} 脚本（不会执行）`
                              : ""}
                            {candidate.binaryCount > 0
                              ? ` · ${candidate.binaryCount} 二进制（不会执行）`
                              : ""}
                          </span>
                        </div>
                        <p className="mt-1 line-clamp-2 text-muted-foreground">
                          {candidate.description || "无简介"}
                        </p>
                        <p className="mt-1 break-all text-2xs text-muted-foreground/80">
                          来源：
                          {candidate.sources
                            .map(
                              (source) =>
                                `${source.label} · ${source.scope === "global" ? "全局" : "项目"}`,
                            )
                            .join("；")}
                        </p>
                        {candidate.status === "name-conflict" && checked ? (
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <span className="text-destructive">
                              已存在同名技能：{candidate.conflictName ?? candidate.conflictRecordId}
                            </span>
                            <select
                              className="h-7 rounded border border-border bg-background px-1.5 text-xs"
                              value={policyFor(candidate)}
                              onChange={(event) =>
                                setPolicies((current) => ({
                                  ...current,
                                  [candidate.key]: event.target.value as
                                    | "keep"
                                    | "replace"
                                    | "rename",
                                }))
                              }
                              aria-label={`处理 ${candidate.name} 的同名冲突`}
                            >
                              <option value="keep">保留现有（跳过）</option>
                              <option value="replace">替换现有记录</option>
                              <option value="rename">改名导入</option>
                            </select>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
            取消
          </Button>
          <Button
            size="sm"
            disabled={busy || selected.size === 0}
            onClick={() =>
              void onImport(
                [...selected].map((key) => {
                  const candidate = candidates.find((entry) => entry.key === key);
                  return {
                    key,
                    ...(candidate?.status === "name-conflict"
                      ? { policy: policyFor(candidate) }
                      : {}),
                  };
                }),
              )
            }
          >
            {busy ? "导入中…" : `导入 ${selected.size} 个`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
