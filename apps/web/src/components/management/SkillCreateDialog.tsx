/* oxlint-disable t3code/no-untranslated-copy -- local Chinese skill create/upload copy */
import type { EnvironmentId, SkillInstallSource } from "@t3tools/contracts";
import { FolderOpenIcon, LoaderCircleIcon, PackagePlusIcon, UploadIcon } from "lucide-react";
import { useState } from "react";

import { useAtomCommand } from "../../state/use-atom-command";
import { skillLibraryCreate } from "../../state/skillLibrary";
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

export function SkillCreateDialog({
  open,
  onOpenChange,
  environmentId,
  onCreated,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly environmentId: EnvironmentId;
  readonly onCreated: () => void;
}) {
  const create = useAtomCommand(skillLibraryCreate, { reportFailure: false });
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [tags, setTags] = useState("");
  const [instructions, setInstructions] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setName("");
    setDescription("");
    setTags("");
    setInstructions("");
    setError(null);
  };

  const submit = async () => {
    setError(null);
    if (
      name.trim().length === 0 ||
      description.trim().length === 0 ||
      instructions.trim().length === 0
    ) {
      setError("名称、简介和指令内容不能为空。");
      return;
    }
    setBusy(true);
    const result = await create({
      environmentId,
      input: {
        name: name.trim(),
        description: description.trim(),
        instructions: instructions.trim(),
        tags: tags
          .split(",")
          .map((tag) => tag.trim())
          .filter(Boolean),
      },
    });
    setBusy(false);
    if (result._tag === "Failure" || !result.value.ok) {
      setError(result._tag === "Success" ? (result.value.error ?? "创建技能失败") : "创建技能失败");
      return;
    }
    reset();
    onCreated();
    onOpenChange(false);
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) reset();
        onOpenChange(next);
      }}
    >
      <DialogPopup className="max-h-[88vh] w-[min(42rem,calc(100vw-2rem))] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>创建技能</DialogTitle>
          <DialogDescription>
            在研伴技能库中创建一个 SKILL.md 技能，随后可分发给各 Agent。
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3 px-6 pb-2">
          <label className="grid gap-1.5 text-sm">
            <span className="font-medium">名称</span>
            <Input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="例如 weekly-report"
            />
          </label>
          <label className="grid gap-1.5 text-sm">
            <span className="font-medium">简介</span>
            <Input
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="一句话说明这个技能做什么"
            />
          </label>
          <label className="grid gap-1.5 text-sm">
            <span className="font-medium">标签（逗号分隔）</span>
            <Input
              value={tags}
              onChange={(event) => setTags(event.target.value)}
              placeholder="效率, 文档"
            />
          </label>
          <label className="grid gap-1.5 text-sm">
            <span className="font-medium">SKILL.md 指令内容</span>
            <Textarea
              rows={9}
              value={instructions}
              onChange={(event) => setInstructions(event.target.value)}
              placeholder="描述技能触发条件、步骤、输出格式与注意事项。"
            />
          </label>
          {error === null ? null : (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)} disabled={busy}>
            取消
          </Button>
          <Button type="button" onClick={() => void submit()} disabled={busy}>
            {busy ? <LoaderCircleIcon className="animate-spin" /> : <PackagePlusIcon />}
            {busy ? "创建中…" : "创建技能"}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

export function SkillUploadDialog({
  open,
  onOpenChange,
  pickFolder,
  pickSkillArchive,
  onSourceReady,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly pickFolder?: (() => Promise<string | null>) | undefined;
  readonly pickSkillArchive?: (() => Promise<string | null>) | undefined;
  readonly onSourceReady: (source: SkillInstallSource, title: string) => void;
}) {
  const [mode, setMode] = useState<"folder" | "zip">("folder");
  const [folderPath, setFolderPath] = useState("");
  const [zipPath, setZipPath] = useState("");
  const [error, setError] = useState<string | null>(null);

  const basename = (value: string) => value.split(/[\\/]/u).filter(Boolean).at(-1) ?? "本地技能";

  const chooseFolder = async () => {
    setError(null);
    if (pickFolder) {
      const path = await pickFolder();
      if (path !== null) onSourceReady({ kind: "folder", path }, basename(path));
      return;
    }
    if (folderPath.trim().length === 0) {
      setError("请填写技能文件夹或 SKILL.md 的绝对路径。");
      return;
    }
    onSourceReady({ kind: "folder", path: folderPath.trim() }, basename(folderPath));
  };

  const chooseZip = async () => {
    setError(null);
    if (pickSkillArchive) {
      const path = await pickSkillArchive();
      if (path !== null) onSourceReady({ kind: "zip", path }, basename(path));
      return;
    }
    if (zipPath.trim().length === 0) {
      setError("请填写 ZIP 文件的绝对路径。");
      return;
    }
    onSourceReady({ kind: "zip", path: zipPath.trim() }, basename(zipPath));
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup className="max-w-xl">
        <DialogHeader>
          <DialogTitle>上传技能</DialogTitle>
          <DialogDescription>
            从本地文件夹或 ZIP 包导入技能。安装前会扫描文件、符号链接与脚本，不会执行任何脚本。
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 px-6 pb-2">
          <div className="flex gap-1 rounded-lg bg-muted/70 p-0.5">
            {(["folder", "zip"] as const).map((id) => (
              <button
                key={id}
                type="button"
                className={`h-7 flex-1 rounded-md text-xs font-medium ${
                  mode === id ? "bg-background shadow-xs" : "text-muted-foreground"
                }`}
                onClick={() => setMode(id)}
              >
                {id === "folder" ? "本地文件夹" : "ZIP 文件"}
              </button>
            ))}
          </div>
          {mode === "folder" ? (
            <div className="space-y-2 rounded-lg border border-border/70 p-3">
              <p className="text-sm">选择一个包含 SKILL.md 的技能文件夹，或填写其绝对路径。</p>
              {pickFolder ? (
                <Button type="button" variant="outline" onClick={() => void chooseFolder()}>
                  <FolderOpenIcon />
                  选择文件夹
                </Button>
              ) : (
                <div className="flex gap-2">
                  <Input
                    value={folderPath}
                    onChange={(event) => setFolderPath(event.target.value)}
                    placeholder="技能文件夹或 SKILL.md 绝对路径"
                  />
                  <Button type="button" onClick={() => void chooseFolder()}>
                    扫描
                  </Button>
                </div>
              )}
            </div>
          ) : (
            <div className="space-y-2 rounded-lg border border-border/70 p-3">
              <p className="text-sm">选择 ZIP 技能包，会校验路径穿越、符号链接、文件大小与数量。</p>
              {pickSkillArchive ? (
                <Button type="button" variant="outline" onClick={() => void chooseZip()}>
                  <UploadIcon />
                  选择 ZIP
                </Button>
              ) : (
                <div className="flex gap-2">
                  <Input
                    value={zipPath}
                    onChange={(event) => setZipPath(event.target.value)}
                    placeholder="ZIP 文件绝对路径"
                  />
                  <Button type="button" onClick={() => void chooseZip()}>
                    扫描
                  </Button>
                </div>
              )}
            </div>
          )}
          {error === null ? null : (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          )}
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            取消
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
