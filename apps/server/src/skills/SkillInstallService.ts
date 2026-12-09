// @effect-diagnostics nodeBuiltinImport:off globalDate:off globalTimers:off - managed skill installation and update pipeline.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Yauzl from "yauzl";

import type {
  SkillConflictPolicy,
  SkillInstallPreview,
  SkillInstallSource,
  SkillLibraryInstallInput,
  SkillLibraryInstallResult,
  SkillLibraryRecord,
  SkillLibraryScanResult,
  SkillUpdateAllResult,
  SkillUpdateCheckItem,
  SkillUpdateCheckResult,
  SkillUpdateItemResult,
} from "@t3tools/contracts";

import {
  createSkillLibraryService,
  resolveSkillFolderRoot,
  scanSkillFolder,
  type SkillFolderScan,
} from "./SkillLibraryService.ts";

const LIBRARY_DIR = "skill-library";
const RECORDS_FILE = "skill-library.json";
const MAX_FILES = 2_000;
const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
const MAX_FILE_BYTES = 2 * 1024 * 1024;

const GIT_TIMEOUT_MS = 120_000;
const MAX_SEARCH_DIRS = 250;
const SKIP_DIRS = new Set([".git", "node_modules", "dist", "dist-electron", ".next", ".cache"]);

interface SourceResolution {
  readonly root: string;
  readonly cleanup: (() => Promise<void>) | undefined;
  readonly sourceType: SkillLibraryRecord["sourceType"];
  readonly sourcePath: string;
  readonly sourceUrl?: string | undefined;
  readonly sourceRef?: string | undefined;
  readonly sourceCommit?: string | undefined;
  readonly sourceSubdir?: string | undefined;
  readonly sourceLabel?: string | undefined;
}

interface PreparedScan {
  readonly resolution: SourceResolution;
  readonly scan: SkillFolderScan;
}

function normalizeRecord(raw: unknown): SkillLibraryRecord | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const record = raw as Partial<SkillLibraryRecord> & Record<string, unknown>;
  if (typeof record.id !== "string" || typeof record.name !== "string") return undefined;
  return {
    ...(record as SkillLibraryRecord),
    sourceType:
      (record.sourceType as SkillLibraryRecord["sourceType"] | undefined) ?? "local-folder",
    sourcePath: typeof record.sourcePath === "string" ? record.sourcePath : "",
    tags: Array.isArray(record.tags)
      ? record.tags.filter((tag): tag is string => typeof tag === "string")
      : [],
    importedAt:
      typeof record.importedAt === "string" ? record.importedAt : new Date(0).toISOString(),
    contentHash: typeof record.contentHash === "string" ? record.contentHash : "",
    skillMdPath: typeof record.skillMdPath === "string" ? record.skillMdPath : "SKILL.md",
    libraryPath: typeof record.libraryPath === "string" ? record.libraryPath : "",
    fileCount: typeof record.fileCount === "number" ? record.fileCount : 0,
    totalBytes: typeof record.totalBytes === "number" ? record.totalBytes : 0,
    scriptCount: typeof record.scriptCount === "number" ? record.scriptCount : 0,
    binaryCount: typeof record.binaryCount === "number" ? record.binaryCount : 0,
    conflictStatus: record.conflictStatus ?? "none",
  };
}

async function readRecords(baseDir: string): Promise<SkillLibraryRecord[]> {
  try {
    const raw: unknown = JSON.parse(
      await NodeFSP.readFile(NodePath.join(baseDir, RECORDS_FILE), "utf8"),
    );
    if (
      typeof raw !== "object" ||
      raw === null ||
      !Array.isArray((raw as { records?: unknown }).records)
    ) {
      return [];
    }
    return (raw as { records: unknown[] }).records
      .map(normalizeRecord)
      .filter((record): record is SkillLibraryRecord => record !== undefined);
  } catch {
    return [];
  }
}

async function writeRecords(
  baseDir: string,
  records: ReadonlyArray<SkillLibraryRecord>,
): Promise<void> {
  const filePath = NodePath.join(baseDir, RECORDS_FILE);
  const temp = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  await NodeFSP.mkdir(baseDir, { recursive: true });
  await NodeFSP.writeFile(temp, `${JSON.stringify({ records }, null, 2)}\n`, "utf8");
  await NodeFSP.rename(temp, filePath);
}

async function run(
  command: string,
  args: ReadonlyArray<string>,
  options: { readonly cwd?: string | undefined; readonly timeoutMs?: number | undefined } = {},
) {
  return await new Promise<{
    readonly code: number;
    readonly stdout: string;
    readonly stderr: string;
  }>((resolve, reject) => {
    const child = NodeChildProcess.spawn(command, [...args], {
      cwd: options.cwd,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      reject(new Error(`命令超时：${command}`));
    }, options.timeoutMs ?? GIT_TIMEOUT_MS);
    child.stdout.on("data", (chunk: Buffer) => {
      stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code: code ?? -1, stdout, stderr });
    });
  });
}

async function git(
  args: ReadonlyArray<string>,
  cwd?: string,
): Promise<{ readonly code: number; readonly stdout: string; readonly stderr: string }> {
  return await run("git", args, { cwd });
}

async function gitHead(cwd: string): Promise<string | undefined> {
  const result = await git(["rev-parse", "HEAD"], cwd);
  return result.code === 0 ? result.stdout.trim() : undefined;
}

async function findSkillDirectories(root: string): Promise<string[]> {
  const found: string[] = [];
  const walk = async (directory: string, depth: number): Promise<void> => {
    if (depth > 5 || found.length >= MAX_SEARCH_DIRS) return;
    let entries;
    try {
      entries = await NodeFSP.readdir(directory, { withFileTypes: true });
    } catch {
      return;
    }
    if (entries.some((entry) => entry.isFile() && entry.name.toLowerCase() === "skill.md")) {
      found.push(directory);
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || SKIP_DIRS.has(entry.name)) continue;
      await walk(NodePath.join(directory, entry.name), depth + 1);
    }
  };
  await walk(root, 0);
  return found;
}

function inside(root: string, candidate: string): boolean {
  const relative = NodePath.relative(root, candidate);
  return (
    relative.length > 0 &&
    !relative.startsWith(`..${NodePath.sep}`) &&
    !NodePath.isAbsolute(relative)
  );
}

async function chooseSkillRoot(
  repoRoot: string,
  subdir: string | undefined,
): Promise<{ readonly root: string; readonly relativeSubdir?: string | undefined }> {
  if (subdir !== undefined && subdir.trim() !== "") {
    const candidate = NodePath.resolve(repoRoot, subdir.trim());
    if (
      !inside(repoRoot, candidate) &&
      NodePath.normalize(candidate) !== NodePath.normalize(repoRoot)
    ) {
      throw new Error("子目录越界，已拒绝");
    }
    await NodeFSP.access(NodePath.join(candidate, "SKILL.md"));
    return {
      root: candidate,
      relativeSubdir: NodePath.relative(repoRoot, candidate).replaceAll("\\", "/") || undefined,
    };
  }
  if (
    await NodeFSP.access(NodePath.join(repoRoot, "SKILL.md")).then(
      () => true,
      () => false,
    )
  ) {
    return { root: repoRoot };
  }
  const candidates = await findSkillDirectories(repoRoot);
  if (candidates.length === 1) {
    const root = candidates[0]!;
    return {
      root,
      relativeSubdir: NodePath.relative(repoRoot, root).replaceAll("\\", "/") || undefined,
    };
  }
  if (candidates.length === 0) throw new Error("未找到包含 SKILL.md 的技能目录");
  const names = candidates
    .slice(0, 8)
    .map((candidate) => NodePath.relative(repoRoot, candidate).replaceAll("\\", "/"))
    .join("、");
  throw new Error(`仓库中有多个技能目录，请填写子目录：${names}`);
}

async function extractZip(archivePath: string, destination: string): Promise<void> {
  const zip = await new Promise<Yauzl.ZipFile>((resolve, reject) => {
    Yauzl.open(
      archivePath,
      { lazyEntries: true, autoClose: true, validateEntrySizes: true, strictFileNames: true },
      (error, opened) => {
        if (error || !opened) reject(error ?? new Error("无法打开 ZIP"));
        else resolve(opened);
      },
    );
  });
  let fileCount = 0;
  let totalBytes = 0;
  await new Promise<void>((resolve, reject) => {
    const fail = (error: unknown) => {
      zip.removeAllListeners();
      reject(error instanceof Error ? error : new Error(String(error)));
    };
    const next = () => zip.readEntry();
    zip.on("error", fail);
    zip.on("end", () => resolve());
    zip.on("entry", (entry: Yauzl.Entry) => {
      void (async () => {
        try {
          const rawName = entry.fileName;
          if (rawName.includes("\\") || NodePath.isAbsolute(rawName))
            throw new Error(`ZIP 含非法路径：${rawName}`);
          const segments = rawName.split("/").filter((segment) => segment.length > 0);
          if (segments.some((segment) => segment === ".." || segment === "."))
            throw new Error(`ZIP 含路径穿越：${rawName}`);
          const mode = (entry.externalFileAttributes >>> 16) & 0o170000;
          if (mode === 0o120000) throw new Error(`ZIP 含符号链接：${rawName}`);
          const target = NodePath.join(destination, ...segments);
          if (
            !inside(destination, target) &&
            NodePath.normalize(target) !== NodePath.normalize(destination)
          ) {
            throw new Error(`ZIP 路径越界：${rawName}`);
          }
          if (rawName.endsWith("/")) {
            await NodeFSP.mkdir(target, { recursive: true });
            next();
            return;
          }
          fileCount += 1;
          totalBytes += entry.uncompressedSize;
          if (fileCount > MAX_FILES) throw new Error("ZIP 文件数量超过限制");
          if (totalBytes > MAX_TOTAL_BYTES) throw new Error("ZIP 总大小超过限制");
          if (entry.uncompressedSize > MAX_FILE_BYTES) throw new Error(`ZIP 文件过大：${rawName}`);
          await NodeFSP.mkdir(NodePath.dirname(target), { recursive: true });
          await new Promise<void>((finish, failStream) => {
            zip.openReadStream(entry, (streamError, stream) => {
              if (streamError || !stream) {
                failStream(streamError ?? new Error("无法读取 ZIP 成员"));
                return;
              }
              const file = NodeFS.createWriteStream(target);
              stream.pipe(file);
              stream.on("error", failStream);
              file.on("error", failStream);
              file.on("finish", () => finish());
            });
          });
          next();
        } catch (error) {
          fail(error);
        }
      })();
    });
    next();
  });
}

async function extractZipSafe(
  archivePath: string,
): Promise<{ readonly root: string; readonly cleanup: () => Promise<void> }> {
  const temp = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-skill-zip-"));
  try {
    await extractZip(archivePath, temp);
    const chosen = await chooseSkillRoot(temp, undefined);
    return {
      root: chosen.root,
      cleanup: async () => NodeFSP.rm(temp, { recursive: true, force: true }),
    };
  } catch (error) {
    await NodeFSP.rm(temp, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
}

async function resolveSource(source: SkillInstallSource): Promise<SourceResolution> {
  if (source.kind === "folder") {
    const root = await resolveSkillFolderRoot(source.path);
    return { root, cleanup: undefined, sourceType: "local-folder", sourcePath: root };
  }
  if (source.kind === "zip") {
    const extracted = await extractZipSafe(source.path);
    return {
      root: extracted.root,
      cleanup: extracted.cleanup,
      sourceType: "local-zip",
      sourcePath: source.path,
    };
  }
  if (source.kind === "git") {
    const temp = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-skill-git-"));
    try {
      const branch = source.ref && source.ref !== "HEAD" ? source.ref : undefined;
      const clone = await git([
        "clone",
        "--depth",
        "1",
        "--single-branch",
        ...(branch ? ["--branch", branch] : []),
        source.url,
        temp,
      ]);
      if (clone.code !== 0)
        throw new Error(`Git 克隆失败：${clone.stderr.trim() || "请检查仓库地址或网络"}`);
      const chosen = await chooseSkillRoot(temp, source.subdir);
      const commit = await gitHead(temp);
      return {
        root: chosen.root,
        cleanup: async () => NodeFSP.rm(temp, { recursive: true, force: true }),
        sourceType: "git",
        sourcePath: source.url,
        sourceUrl: source.url,
        sourceRef: source.ref ?? "HEAD",
        sourceCommit: commit,
        sourceSubdir: chosen.relativeSubdir,
        sourceLabel: source.url,
      };
    } catch (error) {
      await NodeFSP.rm(temp, { recursive: true, force: true }).catch(() => undefined);
      throw error;
    }
  }
  const sourcePath = `skills.sh:${source.source}/${source.skillId}`;
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u.test(source.source)) {
    throw new Error("该 skills.sh 来源不是 GitHub 仓库，当前无法自动安装");
  }
  const url = `https://github.com/${source.source}.git`;
  const temp = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-skill-market-"));
  try {
    const clone = await git(["clone", "--depth", "1", "--single-branch", url, temp]);
    if (clone.code !== 0) throw new Error(`Git 克隆失败：${clone.stderr.trim() || "请检查网络"}`);
    const candidates = await findSkillDirectories(temp);
    let chosen: { root: string; relativeSubdir?: string | undefined } | undefined;
    for (const candidate of candidates) {
      const scan = await scanSkillFolder(candidate).catch(() => undefined);
      if (scan && scan.name.trim().toLowerCase() === source.skillId.trim().toLowerCase()) {
        chosen = {
          root: candidate,
          relativeSubdir: NodePath.relative(temp, candidate).replaceAll("\\", "/") || undefined,
        };
        break;
      }
    }
    if (!chosen) {
      const byName = candidates.find(
        (candidate) => NodePath.basename(candidate).toLowerCase() === source.skillId.toLowerCase(),
      );
      if (byName)
        chosen = {
          root: byName,
          relativeSubdir: NodePath.relative(temp, byName).replaceAll("\\", "/") || undefined,
        };
    }
    if (!chosen) throw new Error(`仓库中未找到技能：${source.skillId}`);
    const commit = await gitHead(temp);
    return {
      root: chosen.root,
      cleanup: async () => NodeFSP.rm(temp, { recursive: true, force: true }),
      sourceType: "market",
      sourcePath,
      sourceUrl: url,
      sourceRef: "HEAD",
      sourceCommit: commit,
      sourceSubdir: chosen.relativeSubdir,
      sourceLabel: `skills.sh · @${source.source}`,
    };
  } catch (error) {
    await NodeFSP.rm(temp, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
}

async function scanSource(source: SkillInstallSource): Promise<PreparedScan> {
  const resolution = await resolveSource(source);
  try {
    const scan = await scanSkillFolder(resolution.root);
    return { resolution, scan };
  } catch (error) {
    await resolution.cleanup?.().catch(() => undefined);
    throw error;
  }
}

function previewFromScan(
  source: SkillInstallSource,
  scan: SkillFolderScan,
  records: ReadonlyArray<SkillLibraryRecord>,
): SkillInstallPreview {
  const duplicate = records.find((record) => record.contentHash === scan.contentHash);
  const nameConflict = records.find(
    (record) =>
      record.contentHash !== scan.contentHash &&
      record.name.trim().toLowerCase() === scan.name.trim().toLowerCase(),
  );
  const warnings: string[] = [];
  if (scan.scriptCount > 0)
    warnings.push(`包含 ${scan.scriptCount} 个脚本文件；安装不会自动执行任何脚本。`);
  if (scan.binaryCount > 0) warnings.push(`包含 ${scan.binaryCount} 个二进制文件。`);
  return {
    source,
    name: scan.name,
    description: scan.description,
    tags: [...scan.tags],
    fileCount: scan.files.length,
    totalBytes: scan.totalBytes,
    scriptCount: scan.scriptCount,
    binaryCount: scan.binaryCount,
    contentHash: scan.contentHash,
    files: scan.files.map((file) => ({
      relativePath: file.relativePath,
      size: file.size,
      kind: file.kind,
    })),
    duplicate: duplicate !== undefined,
    ...(duplicate ? { duplicateRecordId: duplicate.id } : {}),
    ...(nameConflict
      ? { nameConflictRecordId: nameConflict.id, nameConflictName: nameConflict.name }
      : {}),
    warnings,
  };
}

export async function scanInstallSource(
  baseDir: string,
  source: SkillInstallSource,
): Promise<SkillLibraryScanResult> {
  try {
    const prepared = await scanSource(source);
    try {
      return {
        ok: true,
        preview: previewFromScan(source, prepared.scan, await readRecords(baseDir)),
      };
    } finally {
      await prepared.resolution.cleanup?.().catch(() => undefined);
    }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "扫描失败" };
  }
}

async function rewriteSkillName(
  sourceRoot: string,
  name: string,
): Promise<{ readonly root: string; readonly cleanup: () => Promise<void> }> {
  const temp = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-skill-rename-"));
  try {
    await NodeFSP.cp(sourceRoot, temp, { recursive: true, dereference: false });
    const skillPath = NodePath.join(temp, "SKILL.md");
    const text = await NodeFSP.readFile(skillPath, "utf8");
    const next = text.replace(/^name:\s*.*$/mu, `name: ${name}`);
    if (next === text) throw new Error("无法改写 SKILL.md 名称");
    await NodeFSP.writeFile(skillPath, next, "utf8");
    return { root: temp, cleanup: async () => NodeFSP.rm(temp, { recursive: true, force: true }) };
  } catch (error) {
    await NodeFSP.rm(temp, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
}

function recordFromScan(
  scan: SkillFolderScan,
  source: SourceResolution,
  id: string,
  conflictStatus: SkillLibraryRecord["conflictStatus"] = "none",
): SkillLibraryRecord {
  return {
    id,
    name: scan.name,
    description: scan.description,
    tags: [...scan.tags],
    sourceType: source.sourceType,
    sourcePath: source.sourcePath,
    ...(source.sourceUrl ? { sourceUrl: source.sourceUrl } : {}),
    ...(source.sourceRef ? { sourceRef: source.sourceRef } : {}),
    ...(source.sourceCommit ? { sourceCommit: source.sourceCommit } : {}),
    ...(source.sourceSubdir ? { sourceSubdir: source.sourceSubdir } : {}),
    ...(source.sourceLabel ? { sourceLabel: source.sourceLabel } : {}),
    importedAt: new Date().toISOString(),
    contentHash: scan.contentHash,
    skillMdPath: scan.skillMd,
    libraryPath: NodePath.join(LIBRARY_DIR, id),
    fileCount: scan.files.length,
    totalBytes: scan.totalBytes,
    scriptCount: scan.scriptCount,
    binaryCount: scan.binaryCount,
    conflictStatus,
  };
}

async function copyIntoLibrary(baseDir: string, id: string, sourceRoot: string): Promise<void> {
  const finalDir = NodePath.join(baseDir, LIBRARY_DIR, id);
  const temp = `${finalDir}.tmp-${process.pid}-${Date.now()}`;
  await NodeFSP.rm(temp, { recursive: true, force: true });
  await NodeFSP.mkdir(NodePath.dirname(finalDir), { recursive: true });
  await NodeFSP.cp(sourceRoot, temp, { recursive: true, dereference: false });
  await NodeFSP.rename(temp, finalDir);
}

export async function installSkillSource(
  baseDir: string,
  input: SkillLibraryInstallInput,
): Promise<SkillLibraryInstallResult> {
  try {
    const records = await readRecords(baseDir);
    const prepared = await scanSource(input.source);
    let scan = prepared.scan;
    let sourceRoot = prepared.resolution.root;
    let renameCleanup: (() => Promise<void>) | undefined;
    try {
      const duplicate = records.find((record) => record.contentHash === scan.contentHash);
      if (duplicate) return { ok: true, record: duplicate, duplicate: true };
      const nameConflict = records.find(
        (record) =>
          record.contentHash !== scan.contentHash &&
          record.name.trim().toLowerCase() === scan.name.trim().toLowerCase(),
      );
      if (nameConflict) {
        const policy: SkillConflictPolicy = input.conflictPolicy ?? "keep";
        if (policy === "keep")
          return { ok: false, error: `同名技能已存在：${nameConflict.name}，未覆盖` };
        if (policy === "replace") {
          const deleted = await createSkillLibraryService(baseDir).delete(nameConflict.id);
          if (!deleted.ok) return { ok: false, error: deleted.error ?? "替换失败：旧记录仍有部署" };
        } else {
          const renameTo = input.renameTo?.trim() || `${scan.name}-2`;
          const renamed = await rewriteSkillName(sourceRoot, renameTo);
          renameCleanup = renamed.cleanup;
          scan = await scanSkillFolder(renamed.root);
          sourceRoot = renamed.root;
        }
      }
      const id = `skill.${scan.contentHash.slice(0, 16)}`;
      await copyIntoLibrary(baseDir, id, sourceRoot);
      const record = recordFromScan(scan, prepared.resolution, id);
      await writeRecords(baseDir, [...(await readRecords(baseDir)), record]);
      return { ok: true, record, duplicate: false };
    } finally {
      await renameCleanup?.().catch(() => undefined);
      await prepared.resolution.cleanup?.().catch(() => undefined);
    }
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : "安装失败" };
  }
}

async function remoteCommit(url: string, ref: string | undefined): Promise<string> {
  const target = ref && ref !== "HEAD" ? ref : "HEAD";
  const result = await git(["ls-remote", url, target]);
  if (result.code !== 0) throw new Error(result.stderr.trim() || "无法检查上游");
  const line = result.stdout.split(/\r?\n/u).find((candidate) => candidate.trim().length > 0);
  if (!line) throw new Error("上游没有返回 commit");
  return line.split(/\s+/u)[0]!;
}

export async function checkSkillUpdates(baseDir: string): Promise<SkillUpdateCheckResult> {
  const records = await readRecords(baseDir);
  const items: SkillUpdateCheckItem[] = [];
  for (const record of records) {
    if ((record.sourceType !== "git" && record.sourceType !== "market") || !record.sourceUrl) {
      items.push({
        id: record.id,
        name: record.name,
        status: "no-upstream",
        detail: "本地导入，无上游版本",
      });
      continue;
    }
    try {
      const libraryScan = await scanSkillFolder(NodePath.join(baseDir, record.libraryPath));
      if (libraryScan.contentHash !== record.contentHash) {
        items.push({
          id: record.id,
          name: record.name,
          status: "local-modified",
          detail: "中央库内容已被修改，不自动覆盖",
        });
        continue;
      }
      const commit = await remoteCommit(record.sourceUrl, record.sourceRef);
      if (record.sourceCommit !== undefined && commit === record.sourceCommit) {
        items.push({
          id: record.id,
          name: record.name,
          status: "up-to-date",
          remoteCommit: commit,
        });
      } else {
        items.push({
          id: record.id,
          name: record.name,
          status: "update-available",
          remoteCommit: commit,
        });
      }
    } catch (error) {
      items.push({
        id: record.id,
        name: record.name,
        status: "failed",
        detail: error instanceof Error ? error.message : "检查失败",
      });
    }
  }
  return {
    ok: true,
    items,
    summary: {
      updateAvailable: items.filter((item) => item.status === "update-available").length,
      upToDate: items.filter((item) => item.status === "up-to-date").length,
      localModified: items.filter((item) => item.status === "local-modified").length,
      noUpstream: items.filter((item) => item.status === "no-upstream").length,
      failed: items.filter((item) => item.status === "failed").length,
    },
  };
}

async function updateOne(
  baseDir: string,
  record: SkillLibraryRecord,
): Promise<SkillUpdateItemResult> {
  const libraryPath = NodePath.join(baseDir, record.libraryPath);
  try {
    const current = await scanSkillFolder(libraryPath);
    if (current.contentHash !== record.contentHash) {
      return { id: record.id, name: record.name, status: "skipped", detail: "本地已修改，未覆盖" };
    }
    if (!record.sourceUrl)
      return { id: record.id, name: record.name, status: "skipped", detail: "无上游来源" };
    const prepared = await scanSource({
      kind: "git",
      url: record.sourceUrl,
      ...(record.sourceRef ? { ref: record.sourceRef } : {}),
      ...(record.sourceSubdir ? { subdir: record.sourceSubdir } : {}),
    });
    try {
      if (prepared.scan.contentHash === record.contentHash) {
        return { id: record.id, name: record.name, status: "skipped", detail: "已是最新" };
      }
      const backupRoot = NodePath.join(baseDir, LIBRARY_DIR, ".backups");
      await NodeFSP.mkdir(backupRoot, { recursive: true });
      const backup = NodePath.join(backupRoot, `${record.id}-${Date.now()}`);
      await NodeFSP.rename(libraryPath, backup);
      try {
        await copyIntoLibrary(baseDir, record.id, prepared.resolution.root);
        const nextRecord = recordFromScan(prepared.scan, prepared.resolution, record.id);
        const merged: SkillLibraryRecord = {
          ...record,
          ...nextRecord,
          id: record.id,
          importedAt: record.importedAt,
          updatedAt: new Date().toISOString(),
          sourceType: record.sourceType,
          sourcePath: record.sourcePath,
          sourceLabel: record.sourceLabel,
          conflictStatus: "none",
        };
        await writeRecords(
          baseDir,
          (await readRecords(baseDir)).map((candidate) =>
            candidate.id === record.id ? merged : candidate,
          ),
        );
        return {
          id: record.id,
          name: record.name,
          status: "updated",
          detail: `已更新并保留回滚点：${backup}`,
        };
      } catch (error) {
        await NodeFSP.rm(libraryPath, { recursive: true, force: true }).catch(() => undefined);
        await NodeFSP.rename(backup, libraryPath).catch(() => undefined);
        throw error;
      }
    } finally {
      await prepared.resolution.cleanup?.().catch(() => undefined);
    }
  } catch (error) {
    return {
      id: record.id,
      name: record.name,
      status: "failed",
      detail: error instanceof Error ? error.message : "更新失败",
    };
  }
}

export async function updateAllSkills(baseDir: string): Promise<SkillUpdateAllResult> {
  const checked = await checkSkillUpdates(baseDir);
  const records = await readRecords(baseDir);
  const items: SkillUpdateItemResult[] = [];
  for (const check of checked.items) {
    if (check.status !== "update-available") continue;
    const record = records.find((candidate) => candidate.id === check.id);
    if (!record) {
      items.push({ id: check.id, name: check.name, status: "failed", detail: "记录不存在" });
      continue;
    }
    items.push(await updateOne(baseDir, record));
  }
  return { ok: true, items };
}
