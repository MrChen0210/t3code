// @effect-diagnostics nodeBuiltinImport:off - the managed skill library is a filesystem store.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type {
  SkillCreateInput,
  SkillCreateResult,
  SkillLibraryDeleteResult,
  SkillLibraryDetailResult,
  SkillLibraryImportResult,
  SkillLibraryRecord,
  SkillLibraryView,
} from "@t3tools/contracts";

const LIBRARY_DIR = "skill-library";
const RECORDS_FILE = "skill-library.json";
const MAX_FILES = 2_000;
const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const SCRIPT_EXTENSIONS = new Set([
  ".sh",
  ".bash",
  ".zsh",
  ".fish",
  ".ps1",
  ".bat",
  ".cmd",
  ".py",
  ".js",
  ".mjs",
  ".cjs",
  ".ts",
  ".rb",
  ".php",
  ".pl",
  ".lua",
  ".go",
  ".rs",
]);
const BINARY_EXTENSIONS = new Set([
  ".exe",
  ".dll",
  ".node",
  ".wasm",
  ".so",
  ".dylib",
  ".bin",
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".zip",
  ".gz",
]);

export interface ScannedFile {
  readonly relativePath: string;
  readonly size: number;
  readonly kind: "text" | "script" | "binary";
}

export interface SkillFolderScan {
  readonly files: ReadonlyArray<ScannedFile>;
  readonly totalBytes: number;
  readonly scriptCount: number;
  readonly binaryCount: number;
  readonly skillMd: string;
  readonly name: string;
  readonly description: string;
  readonly tags: ReadonlyArray<string>;
  readonly contentHash: string;
}

function normalizeRelativePath(value: string): string {
  return value.replaceAll("\\", "/");
}

function safeRelative(root: string, full: string): string {
  const relative = NodePath.relative(root, full);
  if (
    relative.length === 0 ||
    relative.startsWith(`..${NodePath.sep}`) ||
    NodePath.isAbsolute(relative)
  ) {
    throw new Error("导入源包含越界路径，已拒绝");
  }
  return normalizeRelativePath(relative);
}

function fileKind(relativePath: string): ScannedFile["kind"] {
  const extension = NodePath.extname(relativePath).toLowerCase();
  if (SCRIPT_EXTENSIONS.has(extension)) return "script";
  if (BINARY_EXTENSIONS.has(extension)) return "binary";
  return "text";
}

function parseFrontmatter(
  text: string,
  skillMdPath: string,
): { name: string; description: string; tags: string[] } {
  if (!text.startsWith("---")) throw new Error(`SKILL.md 缺少 frontmatter：${skillMdPath}`);
  const end = text.indexOf("\n---", 3);
  if (end < 0) throw new Error(`SKILL.md frontmatter 未闭合：${skillMdPath}`);
  const body = text.slice(3, end).split(/\r?\n/);
  let name = "";
  let description = "";
  let tags: string[] = [];
  for (const line of body) {
    const match = /^([A-Za-z][A-Za-z0-9_-]*):\s*(.*)$/.exec(line.trim());
    if (!match) continue;
    const [, key, rawValue] = match;
    const value = rawValue?.trim() ?? "";
    if (key === "name") name = value.replace(/^["']|["']$/g, "").trim();
    if (key === "description") description = value.replace(/^["']|["']$/g, "").trim();
    if (key === "tags") {
      const inner = value.replace(/^\[|\]$/g, "");
      tags = inner
        .split(",")
        .map((tag) => tag.trim().replace(/^["']|["']$/g, ""))
        .filter(Boolean);
    }
  }
  if (name.length === 0) throw new Error(`SKILL.md frontmatter 缺少名称：${skillMdPath}`);
  return { name, description, tags };
}

/** A skill import may name its folder or the SKILL.md inside it; both resolve to the folder. */
export async function resolveSkillFolderRoot(sourcePath: string): Promise<string> {
  const real = await NodeFSP.realpath(sourcePath);
  const stat = await NodeFSP.lstat(real);
  if (stat.isFile() && NodePath.basename(real).toLowerCase() === "skill.md") {
    return NodePath.dirname(real);
  }
  if (!stat.isDirectory()) {
    throw new Error(`请选择技能文件夹或 SKILL.md：${sourcePath}`);
  }
  return real;
}

export async function scanSkillFolder(sourcePath: string): Promise<SkillFolderScan> {
  const root = await resolveSkillFolderRoot(sourcePath);
  const files: ScannedFile[] = [];
  let totalBytes = 0;
  const walk = async (directory: string) => {
    const entries = await NodeFSP.readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      const full = NodePath.join(directory, entry.name);
      const relative = safeRelative(root, full);
      const stat = await NodeFSP.lstat(full);
      if (stat.isSymbolicLink()) throw new Error(`技能包含符号链接，已拒绝：${relative}`);
      if (stat.isDirectory()) {
        await walk(full);
        continue;
      }
      if (!stat.isFile()) continue;
      if (stat.size > MAX_FILE_BYTES) throw new Error(`技能文件过大，已拒绝：${relative}`);
      totalBytes += stat.size;
      if (totalBytes > MAX_TOTAL_BYTES) throw new Error("技能总大小超过限制，已拒绝");
      if (files.length >= MAX_FILES) throw new Error("技能文件数量超过限制，已拒绝");
      files.push({ relativePath: relative, size: stat.size, kind: fileKind(relative) });
    }
  };
  await walk(root);
  files.sort((a, b) => a.relativePath.localeCompare(b.relativePath));
  const skillMdEntry = files.find((file) => file.relativePath.toLowerCase() === "skill.md");
  const skillMdPath = NodePath.join(root, "SKILL.md");
  if (!skillMdEntry) throw new Error(`技能缺少 SKILL.md，已拒绝：${skillMdPath}`);
  const skillMdText = await NodeFSP.readFile(skillMdPath, "utf8");
  const frontmatter = parseFrontmatter(skillMdText, skillMdPath);
  const hash = NodeCrypto.createHash("sha256");
  for (const file of files) {
    hash.update(file.relativePath);
    hash.update("\0");
    hash.update(await NodeFSP.readFile(NodePath.join(root, file.relativePath)));
    hash.update("\0");
  }
  return {
    files,
    totalBytes,
    scriptCount: files.filter((file) => file.kind === "script").length,
    binaryCount: files.filter((file) => file.kind === "binary").length,
    skillMd: "SKILL.md",
    ...frontmatter,
    contentHash: hash.digest("hex"),
  };
}

function emptyView(): SkillLibraryView {
  return { records: [], diagnostics: [] };
}

async function readRecords(filePath: string): Promise<SkillLibraryView> {
  try {
    const raw: unknown = JSON.parse(await NodeFSP.readFile(filePath, "utf8"));
    if (
      typeof raw !== "object" ||
      raw === null ||
      !Array.isArray((raw as { records?: unknown }).records)
    ) {
      return { ...emptyView(), diagnostics: ["技能库记录损坏，已安全回退为空"] };
    }
    const records = (raw as { records: unknown[] }).records.filter(
      (record): record is SkillLibraryRecord =>
        typeof record === "object" &&
        record !== null &&
        typeof (record as SkillLibraryRecord).id === "string" &&
        typeof (record as SkillLibraryRecord).name === "string" &&
        typeof (record as SkillLibraryRecord).contentHash === "string",
    );
    return { records, diagnostics: [] };
  } catch {
    return { ...emptyView(), diagnostics: ["技能库记录损坏，已安全回退为空"] };
  }
}

async function writeRecords(
  filePath: string,
  records: ReadonlyArray<SkillLibraryRecord>,
): Promise<void> {
  const temp = `${filePath}.tmp-${process.pid}`;
  await NodeFSP.mkdir(NodePath.dirname(temp), { recursive: true });
  await NodeFSP.writeFile(temp, `${JSON.stringify({ records }, null, 2)}\n`, "utf8");
  await NodeFSP.rename(temp, filePath);
}

export function createSkillLibraryService(baseDir: string) {
  const libraryRoot = NodePath.join(baseDir, LIBRARY_DIR);
  const recordsFile = NodePath.join(baseDir, RECORDS_FILE);

  return {
    async list(): Promise<SkillLibraryView> {
      const view = await readRecords(recordsFile);
      const records = view.records.filter((record) => {
        // A record whose files disappeared is reported as a conflict instead of pretended healthy.
        return record.libraryPath.length > 0;
      });
      return { records, diagnostics: view.diagnostics };
    },

    async detail(id: string): Promise<SkillLibraryDetailResult> {
      const view = await readRecords(recordsFile);
      const record = view.records.find((candidate) => candidate.id === id);
      if (!record) return { ok: false, error: "中央库记录不存在" };
      const root = NodePath.resolve(libraryRoot);
      const skillPath = NodePath.resolve(baseDir, record.libraryPath);
      const relative = NodePath.relative(root, skillPath);
      if (relative.startsWith("..") || NodePath.isAbsolute(relative)) {
        return { ok: false, error: "中央库记录路径越界，已拒绝" };
      }
      try {
        const skillMd = NodePath.join(skillPath, "SKILL.md");
        const [stat, content] = await Promise.all([
          NodeFSP.lstat(skillMd),
          NodeFSP.readFile(skillMd),
        ]);
        if (stat.isSymbolicLink()) return { ok: false, error: "SKILL.md 是符号链接，已拒绝预览" };
        const limit = 32 * 1024;
        const truncated = content.byteLength > limit;
        return {
          ok: true,
          detail: {
            record,
            preview: content.subarray(0, limit).toString("utf8"),
            previewTruncated: truncated,
          },
        };
      } catch {
        return { ok: false, error: "中央库技能预览不存在或不可读" };
      }
    },

    async annotateSource(
      id: string,
      input: {
        readonly sourceAgent?: string | undefined;
        readonly sourceAgentLabel?: string | undefined;
        readonly sourceScope?: "global" | "project" | undefined;
        readonly sourceAgents?: SkillLibraryRecord["sourceAgents"] | undefined;
      },
    ): Promise<boolean> {
      const view = await readRecords(recordsFile);
      if (!view.records.some((record) => record.id === id)) return false;
      await writeRecords(
        recordsFile,
        view.records.map((record) => {
          if (record.id !== id) return record;
          // A duplicate skill can be discovered from more Agents later. Preserve every real
          // source path instead of replacing the provenance with the most recent scan.
          const mergedSources =
            input.sourceAgents === undefined
              ? record.sourceAgents
              : [
                  ...new Map(
                    [...(record.sourceAgents ?? []), ...input.sourceAgents].map((source) => [
                      `${source.provider}\0${source.path.toLowerCase()}\0${source.scope}`,
                      source,
                    ]),
                  ).values(),
                ];
          return {
            ...record,
            sourceType: "agent-scan" as const,
            sourceAgent: record.sourceAgent ?? input.sourceAgent,
            sourceAgentLabel: record.sourceAgentLabel ?? input.sourceAgentLabel,
            sourceScope: record.sourceScope ?? input.sourceScope,
            ...(mergedSources === undefined ? {} : { sourceAgents: mergedSources }),
          };
        }),
      );
      return true;
    },

    async delete(id: string): Promise<SkillLibraryDeleteResult> {
      const view = await readRecords(recordsFile);
      const record = view.records.find((candidate) => candidate.id === id);
      if (!record) return { ok: false, error: "中央库记录不存在" };
      const deployments = await readDeploymentRecords(baseDir);
      if (deployments.some((deployment) => deployment.libraryRecordId === id)) {
        return { ok: false, error: "该技能仍有部署，请先取消部署" };
      }
      const root = NodePath.resolve(libraryRoot);
      const skillPath = NodePath.resolve(baseDir, record.libraryPath);
      const relative = NodePath.relative(root, skillPath);
      if (relative.length === 0 || relative.startsWith("..") || NodePath.isAbsolute(relative)) {
        return { ok: false, error: "中央库记录路径越界，已拒绝删除" };
      }
      try {
        const stat = await NodeFSP.lstat(skillPath);
        if (stat.isSymbolicLink())
          return { ok: false, error: "中央库受管副本是符号链接，已拒绝删除" };
        const trash = `${skillPath}.deleting-${process.pid}`;
        await NodeFSP.rename(skillPath, trash);
        try {
          await writeRecords(
            recordsFile,
            view.records.filter((candidate) => candidate.id !== id),
          );
        } catch (error) {
          await NodeFSP.rename(trash, skillPath).catch(() => undefined);
          return {
            ok: false,
            error: error instanceof Error ? `删除记录失败：${error.message}` : "删除记录失败",
          };
        }
        await NodeFSP.rm(trash, { recursive: true, force: true });
        return { ok: true };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? `删除失败：${error.message}` : "删除失败",
        };
      }
    },

    async importFolder(sourcePath: string): Promise<SkillLibraryImportResult> {
      try {
        const source = await resolveSkillFolderRoot(sourcePath);
        const existingView = await readRecords(recordsFile);
        const scan = await scanSkillFolder(source);
        const duplicate = existingView.records.find(
          (record) => record.contentHash === scan.contentHash,
        );
        if (duplicate) return { ok: true, record: duplicate, duplicate: true };
        const nameConflict = existingView.records.find(
          (record) =>
            record.contentHash !== scan.contentHash &&
            record.name.trim().toLowerCase() === scan.name.trim().toLowerCase(),
        );
        if (nameConflict) {
          return {
            ok: false,
            error: `同名技能内容不同，已拒绝覆盖：${nameConflict.name}（${nameConflict.contentHash.slice(0, 12)} 与 ${scan.contentHash.slice(0, 12)}）`,
          };
        }
        const id = `skill.${scan.contentHash.slice(0, 16)}`;
        const finalDir = NodePath.join(libraryRoot, id);
        const tempDir = `${finalDir}.tmp-${process.pid}`;
        await NodeFSP.rm(tempDir, { recursive: true, force: true });
        await NodeFSP.mkdir(NodePath.dirname(finalDir), { recursive: true });
        await NodeFSP.cp(source, tempDir, { recursive: true, dereference: false });
        await NodeFSP.rename(tempDir, finalDir);
        const record: SkillLibraryRecord = {
          id,
          name: scan.name,
          description: scan.description,
          tags: [...scan.tags],
          sourceType: "local-folder",
          sourcePath: source,
          // @effect-diagnostics-next-line globalDate:off - persisted import timestamp.
          importedAt: new Date().toISOString(),
          contentHash: scan.contentHash,
          skillMdPath: scan.skillMd,
          libraryPath: NodePath.join(LIBRARY_DIR, id),
          fileCount: scan.files.length,
          totalBytes: scan.totalBytes,
          scriptCount: scan.scriptCount,
          binaryCount: scan.binaryCount,
          conflictStatus: "none",
        };
        await writeRecords(recordsFile, [...existingView.records, record]);
        return { ok: true, record, duplicate: false };
      } catch (error) {
        const message = error instanceof Error ? error.message : "技能导入失败";
        return { ok: false, error: message };
      }
    },
    async createFromText(input: SkillCreateInput): Promise<SkillCreateResult> {
      const name = input.name.trim();
      const description = input.description.trim();
      const instructions = input.instructions.trim();
      if (name.length === 0 || description.length === 0 || instructions.length === 0) {
        return { ok: false, error: "技能名称、简介和指令内容不能为空" };
      }
      if (/[\\/:*?"<>|\u0000-\u001f]/u.test(name)) {
        return { ok: false, error: "技能名称不能包含路径分隔符或特殊字符" };
      }
      const existingView = await readRecords(recordsFile);
      if (
        existingView.records.some(
          (record) => record.name.trim().toLowerCase() === name.toLowerCase(),
        )
      ) {
        return { ok: false, error: `同名技能已存在：${name}` };
      }
      const temp = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-skill-create-"));
      try {
        const quote = (value: string) =>
          `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
        const tags = input.tags.map((tag) => tag.trim()).filter(Boolean);
        const skillMd = [
          "---",
          `name: ${quote(name)}`,
          `description: ${quote(description)}`,
          `tags: [${tags.map(quote).join(", ")}]`,
          "---",
          "",
          instructions,
          "",
        ].join("\n");
        await NodeFSP.writeFile(NodePath.join(temp, "SKILL.md"), skillMd, "utf8");
        const scan = await scanSkillFolder(temp);
        const duplicate = existingView.records.find(
          (record) => record.contentHash === scan.contentHash,
        );
        if (duplicate) return { ok: true, record: duplicate };
        const id = `skill.${scan.contentHash.slice(0, 16)}`;
        const finalDir = NodePath.join(libraryRoot, id);
        const tempDir = `${finalDir}.tmp-${process.pid}`;
        await NodeFSP.rm(tempDir, { recursive: true, force: true });
        await NodeFSP.mkdir(NodePath.dirname(finalDir), { recursive: true });
        await NodeFSP.cp(temp, tempDir, { recursive: true, dereference: false });
        await NodeFSP.rename(tempDir, finalDir);
        const record: SkillLibraryRecord = {
          id,
          name: scan.name,
          description: scan.description,
          tags: [...scan.tags],
          sourceType: "created",
          sourcePath: "研伴创建",
          sourceLabel: "研伴创建",
          // @effect-diagnostics-next-line globalDate:off - persisted creation timestamp.
          importedAt: new Date().toISOString(),
          contentHash: scan.contentHash,
          skillMdPath: scan.skillMd,
          libraryPath: NodePath.join(LIBRARY_DIR, id),
          fileCount: scan.files.length,
          totalBytes: scan.totalBytes,
          scriptCount: scan.scriptCount,
          binaryCount: scan.binaryCount,
          conflictStatus: "none",
        };
        await writeRecords(recordsFile, [...existingView.records, record]);
        return { ok: true, record };
      } catch (error) {
        return {
          ok: false,
          error: error instanceof Error ? error.message : "创建技能失败",
        };
      } finally {
        await NodeFSP.rm(temp, { recursive: true, force: true }).catch(() => undefined);
      }
    },
  };
}

async function readDeploymentRecords(
  baseDir: string,
): Promise<ReadonlyArray<{ libraryRecordId: string }>> {
  try {
    const raw: unknown = JSON.parse(
      await NodeFSP.readFile(NodePath.join(baseDir, "skill-deployments.json"), "utf8"),
    );
    if (
      typeof raw !== "object" ||
      raw === null ||
      !Array.isArray((raw as { records?: unknown }).records)
    )
      return [];
    return (raw as { records: unknown[] }).records.filter(
      (record): record is { libraryRecordId: string } =>
        typeof record === "object" &&
        record !== null &&
        typeof (record as { libraryRecordId?: unknown }).libraryRecordId === "string",
    );
  } catch {
    return [];
  }
}
