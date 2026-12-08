// @effect-diagnostics nodeBuiltinImport:off globalDate:off - managed deployment store and filesystem operations.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import type {
  SkillDeploymentRecord,
  SkillUndeployResult,
  SkillDeploymentResult,
  SkillDeploymentTarget,
} from "@t3tools/contracts";

import { createSkillLibraryService, scanSkillFolder } from "./SkillLibraryService.ts";

const RECORDS_FILE = "skill-deployments.json";
const RESERVED_NAMES = new Set([
  "con",
  "prn",
  "aux",
  "nul",
  ...Array.from({ length: 9 }, (_, index) => `com${index + 1}`),
  ...Array.from({ length: 9 }, (_, index) => `lpt${index + 1}`),
]);

interface DeploymentStore {
  readonly records: ReadonlyArray<SkillDeploymentRecord>;
}

function emptyStore(): DeploymentStore {
  return { records: [] };
}

async function readDeployments(filePath: string): Promise<DeploymentStore> {
  try {
    const raw: unknown = JSON.parse(await NodeFSP.readFile(filePath, "utf8"));
    if (
      typeof raw !== "object" ||
      raw === null ||
      !Array.isArray((raw as { records?: unknown }).records)
    ) {
      return emptyStore();
    }
    const records = (raw as { records: unknown[] }).records.filter(
      (record): record is SkillDeploymentRecord =>
        typeof record === "object" &&
        record !== null &&
        typeof (record as SkillDeploymentRecord).id === "string" &&
        typeof (record as SkillDeploymentRecord).libraryRecordId === "string" &&
        typeof (record as SkillDeploymentRecord).targetId === "string" &&
        typeof (record as SkillDeploymentRecord).targetPath === "string",
    );
    return { records };
  } catch {
    return emptyStore();
  }
}

async function writeDeployments(
  filePath: string,
  records: ReadonlyArray<SkillDeploymentRecord>,
): Promise<void> {
  const temp = `${filePath}.tmp-${process.pid}`;
  await NodeFSP.mkdir(NodePath.dirname(temp), { recursive: true });
  await NodeFSP.writeFile(temp, `${JSON.stringify({ records }, null, 2)}\n`, "utf8");
  await NodeFSP.rename(temp, filePath);
}

function safeSkillDirectoryName(name: string): string | undefined {
  const trimmed = name.trim();
  if (trimmed.length === 0 || trimmed === "." || trimmed === "..") return undefined;
  if (/[\\/:*?"<>|\u0000-\u001f]/.test(trimmed)) return undefined;
  if (trimmed.endsWith(".") || trimmed.endsWith(" ")) return undefined;
  const base = trimmed.split(".")[0]?.toLowerCase() ?? "";
  if (RESERVED_NAMES.has(base)) return undefined;
  return trimmed;
}

function pathInside(root: string, candidate: string): boolean {
  const relative = NodePath.relative(root, candidate);
  return relative.length > 0 && !relative.startsWith("..") && !NodePath.isAbsolute(relative);
}

async function assertNoSymlinkParents(root: string, targetPath: string): Promise<void> {
  const rootStat = await NodeFSP.lstat(root);
  if (rootStat.isSymbolicLink()) throw new Error("部署目标根是符号链接，已拒绝");
  const relativeDir = NodePath.relative(root, NodePath.dirname(targetPath));
  let current = root;
  for (const segment of relativeDir.split(NodePath.sep).filter(Boolean)) {
    current = NodePath.join(current, segment);
    try {
      const stat = await NodeFSP.lstat(current);
      if (stat.isSymbolicLink()) throw new Error(`部署目标父链包含符号链接，已拒绝：${current}`);
    } catch (error) {
      if (error instanceof Error && error.message.includes("符号链接")) throw error;
      return;
    }
  }
}

export interface SkillDeploymentServiceOptions {
  readonly onBeforeRecordWrite?: (() => Promise<void>) | undefined;
  /** Test seam: throwing here exercises the copy fallback without changing production behavior. */
  readonly onBeforeJunction?: (() => Promise<void>) | undefined;
  readonly onBeforeUndeployRecordWrite?: (() => Promise<void>) | undefined;
}

export function createSkillDeploymentService(
  baseDir: string,
  targets: ReadonlyArray<SkillDeploymentTarget>,
  options: SkillDeploymentServiceOptions = {},
) {
  const recordsFile = NodePath.join(baseDir, RECORDS_FILE);
  const library = createSkillLibraryService(baseDir);
  const inflight = new Map<string, Promise<SkillDeploymentResult>>();
  const inflightUndeploy = new Map<string, Promise<SkillUndeployResult>>();

  const findRecord = async (record: SkillDeploymentRecord): Promise<boolean> => {
    try {
      const stat = await NodeFSP.lstat(record.targetPath);
      if (stat.isSymbolicLink() && record.method === "junction") {
        const [targetReal, sourceReal] = await Promise.all([
          NodeFSP.realpath(record.targetPath),
          NodeFSP.realpath(NodePath.join(baseDir, record.managedPath)),
        ]);
        return targetReal === sourceReal;
      }
      const scan = await scanSkillFolder(record.targetPath);
      return scan.contentHash === record.contentHash;
    } catch {
      return false;
    }
  };

  const inspectRecord = async (record: SkillDeploymentRecord): Promise<SkillDeploymentRecord> => {
    try {
      const stat = await NodeFSP.lstat(record.targetPath);
      if (stat.isSymbolicLink() && record.method === "junction") {
        try {
          const [targetReal, sourceReal] = await Promise.all([
            NodeFSP.realpath(record.targetPath),
            NodeFSP.realpath(NodePath.join(baseDir, record.managedPath)),
          ]);
          return targetReal === sourceReal
            ? { ...record, status: "synced" }
            : { ...record, status: "conflict", detail: "链接指向已改变" };
        } catch {
          return { ...record, status: "conflict", detail: "链接无法校验" };
        }
      }
      // Imported skills commonly live in a junctioned Agent directory. A link that resolves to
      // a directory is still a real adopted folder; only non-directory targets are conflicts.
      const targetStat = stat.isSymbolicLink()
        ? await NodeFSP.stat(record.targetPath).catch(() => undefined)
        : stat;
      if (targetStat?.isDirectory() !== true) {
        return { ...record, status: "conflict", detail: "目标不是目录" };
      }
      const scan = await scanSkillFolder(record.targetPath);
      return scan.contentHash === record.contentHash
        ? { ...record, status: "synced" }
        : { ...record, status: "conflict", detail: "目标内容哈希已变化" };
    } catch {
      return { ...record, status: "missing", detail: "目标不存在" };
    }
  };

  const syncLibraryRecord = async (
    libraryRecordId: string,
  ): Promise<
    ReadonlyArray<{ readonly deploymentId: string; readonly ok: boolean; readonly error?: string }>
  > => {
    const store = await readDeployments(recordsFile);
    const catalog = await library.list();
    const libraryRecord = catalog.records.find((record) => record.id === libraryRecordId);
    if (!libraryRecord) return [];
    const sourcePath = NodePath.join(baseDir, libraryRecord.libraryPath);
    const results: Array<{ deploymentId: string; ok: boolean; error?: string }> = [];
    const next: SkillDeploymentRecord[] = [];
    for (const record of store.records) {
      if (record.libraryRecordId !== libraryRecordId) {
        next.push(record);
        continue;
      }
      try {
        if (record.method === "adopted") {
          const scan = await scanSkillFolder(record.targetPath);
          if (scan.contentHash !== libraryRecord.contentHash) {
            throw new Error("原 Agent 技能已被修改，未覆盖");
          }
          next.push(record);
          results.push({ deploymentId: record.id, ok: true });
          continue;
        }
        if (record.method === "junction") {
          const [targetReal, sourceReal] = await Promise.all([
            NodeFSP.realpath(record.targetPath),
            NodeFSP.realpath(sourcePath),
          ]);
          if (targetReal !== sourceReal) throw new Error("链接指向已改变，未自动修复");
        } else {
          const staging = `${record.targetPath}.sync-${process.pid}-${Date.now()}`;
          await NodeFSP.rm(staging, { recursive: true, force: true });
          await NodeFSP.cp(sourcePath, staging, { recursive: true, dereference: false });
          const scan = await scanSkillFolder(staging);
          if (scan.contentHash !== libraryRecord.contentHash) throw new Error("同步副本哈希不一致");
          const trash = `${record.targetPath}.old-${process.pid}-${Date.now()}`;
          await NodeFSP.rename(record.targetPath, trash);
          try {
            await NodeFSP.rename(staging, record.targetPath);
          } catch (error) {
            await NodeFSP.rename(trash, record.targetPath).catch(() => undefined);
            throw error;
          }
          await NodeFSP.rm(trash, { recursive: true, force: true }).catch(() => undefined);
        }
        next.push({
          ...record,
          contentHash: libraryRecord.contentHash,
          deployedAt: new Date().toISOString(),
          status: "synced",
        });
        results.push({ deploymentId: record.id, ok: true });
      } catch (error) {
        next.push(record);
        results.push({
          deploymentId: record.id,
          ok: false,
          error: error instanceof Error ? error.message : "同步失败",
        });
      }
    }
    await writeDeployments(recordsFile, next);
    return results;
  };

  const adopt = async (input: {
    readonly libraryRecordId: string;
    readonly source: {
      readonly provider: string;
      readonly scope: "global" | "project";
      readonly targetId: string;
      readonly targetRoot: string;
      readonly path: string;
    };
  }): Promise<SkillDeploymentResult> => {
    try {
      const catalog = await library.list();
      const libraryRecord = catalog.records.find((record) => record.id === input.libraryRecordId);
      if (!libraryRecord) return { ok: false, error: "中央库记录不存在" };
      const sourcePath = NodePath.resolve(input.source.path);
      const targetRoot = NodePath.resolve(input.source.targetRoot);
      if (!pathInside(targetRoot, sourcePath)) {
        return { ok: false, error: "原技能路径不在目标根内，已拒绝登记" };
      }
      let stat;
      try {
        stat = await NodeFSP.lstat(sourcePath);
      } catch {
        return { ok: false, error: "原技能目录已不存在" };
      }
      if (!stat.isDirectory() && !stat.isSymbolicLink()) {
        return { ok: false, error: "原技能不是目录，已拒绝登记" };
      }
      const scan = await scanSkillFolder(sourcePath);
      const expectedHash = libraryRecord.contentHash;
      if (scan.contentHash !== expectedHash) {
        return { ok: false, error: "原技能内容与中央库记录不一致，未自动覆盖" };
      }
      const store = await readDeployments(recordsFile);
      const existing = store.records.find(
        (record) =>
          record.libraryRecordId === input.libraryRecordId &&
          record.provider === input.source.provider &&
          (record.targetId === input.source.targetId ||
            NodePath.normalize(record.targetPath) === NodePath.normalize(sourcePath)),
      );
      if (existing) {
        return (await findRecord(existing))
          ? { ok: true, record: existing }
          : { ok: false, error: "既有登记与原技能现状不一致" };
      }
      const record: SkillDeploymentRecord = {
        id: `adopt.${libraryRecord.contentHash.slice(0, 12)}.${input.source.targetId}`,
        libraryRecordId: input.libraryRecordId,
        skillName: libraryRecord.name,
        contentHash: scan.contentHash,
        targetId: input.source.targetId,
        provider: input.source.provider,
        scope: input.source.scope,
        targetRoot,
        targetPath: sourcePath,
        managedPath: libraryRecord.libraryPath,
        method: "adopted",
        // @effect-diagnostics-next-line globalDate:off - persisted adoption timestamp.
        deployedAt: new Date().toISOString(),
      };
      await options.onBeforeRecordWrite?.();
      await writeDeployments(recordsFile, [...store.records, record]);
      return { ok: true, record };
    } catch (error) {
      return {
        ok: false as const,
        error: error instanceof Error ? `登记原技能失败：${error.message}` : "登记原技能失败",
      };
    }
  };

  const deploy = async (
    libraryRecordId: string,
    targetId: string,
  ): Promise<SkillDeploymentResult> => {
    const key = `${libraryRecordId}\0${targetId}`;
    const existing = inflight.get(key);
    if (existing) return existing;
    const task = (async () => {
      const target = targets.find((candidate) => candidate.id === targetId);
      if (!target) return { ok: false as const, error: `未知部署目标：${targetId}` };
      if (!target.available)
        return { ok: false as const, error: target.reason || "部署目标不可用" };
      if (!NodePath.isAbsolute(target.rootPath)) {
        return { ok: false as const, error: "部署目标根不是绝对路径，已拒绝" };
      }
      let rootStat;
      try {
        rootStat = await NodeFSP.lstat(target.rootPath);
      } catch {
        return { ok: false as const, error: "部署目标根不存在或不可访问" };
      }
      if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) {
        return { ok: false as const, error: "部署目标根不是可用的普通目录" };
      }
      const catalog = await library.list();
      const libraryRecord = catalog.records.find((record) => record.id === libraryRecordId);
      if (!libraryRecord) return { ok: false as const, error: "中央库记录不存在" };
      const sourcePath = NodePath.join(baseDir, libraryRecord.libraryPath);
      let sourceScan;
      try {
        sourceScan = await scanSkillFolder(sourcePath);
      } catch (error) {
        return {
          ok: false as const,
          error:
            error instanceof Error ? `中央库技能校验失败：${error.message}` : "中央库技能校验失败",
        };
      }
      if (sourceScan.contentHash !== libraryRecord.contentHash) {
        return { ok: false as const, error: "中央库内容哈希与记录不一致，已拒绝部署" };
      }
      const directoryName = safeSkillDirectoryName(libraryRecord.name);
      if (directoryName === undefined) {
        return { ok: false as const, error: "技能名称不能安全用作目标目录名" };
      }
      const targetPath = NodePath.join(target.rootPath, directoryName);
      if (!pathInside(target.rootPath, targetPath)) {
        return { ok: false as const, error: "目标技能路径越界，已拒绝" };
      }
      try {
        await assertNoSymlinkParents(target.rootPath, targetPath);
      } catch (error) {
        return {
          ok: false as const,
          error: error instanceof Error ? error.message : "目标父链校验失败",
        };
      }
      const store = await readDeployments(recordsFile);
      const existingDeployment = store.records.find(
        (record) => record.libraryRecordId === libraryRecordId && record.targetId === targetId,
      );
      if (existingDeployment) {
        if (await findRecord(existingDeployment)) {
          return { ok: true, record: existingDeployment };
        }
        return {
          ok: false as const,
          error: "既有部署记录与目标现状不一致，未自动修复；请先处理该部署",
        };
      }
      // An imported skill may already live in this Agent's root. Register that exact folder
      // instead of replacing the user's own files, so the assignment remains truthful.
      const importedSource = NodePath.resolve(libraryRecord.sourcePath);
      const adoptExisting = async (path: string) => {
        try {
          const info = await NodeFSP.lstat(path);
          if (!info.isDirectory() && !info.isSymbolicLink()) return undefined;
          const scan = await scanSkillFolder(path);
          if (scan.contentHash !== libraryRecord.contentHash) return undefined;
          return await adopt({
            libraryRecordId,
            source: {
              provider: target.provider,
              scope: target.scope,
              targetId: target.id,
              targetRoot: target.rootPath,
              path,
            },
          });
        } catch {
          return undefined;
        }
      };
      if (pathInside(target.rootPath, importedSource)) {
        const imported = await adoptExisting(importedSource);
        if (imported) return imported;
      }
      try {
        await NodeFSP.lstat(targetPath);
        const existing = await adoptExisting(targetPath);
        if (existing) return existing;
        return {
          ok: false as const,
          error: "目标已存在且没有本应用部署记录，已拒绝覆盖",
        };
      } catch {
        // Absent is the expected path.
      }

      const deploymentId = `deploy.${libraryRecord.contentHash.slice(0, 12)}.${targetId}`;
      let created = false;
      let cleanupPath = targetPath;
      try {
        let method: SkillDeploymentRecord["method"] = "junction";
        try {
          await options.onBeforeJunction?.();
          await NodeFSP.symlink(
            sourcePath,
            targetPath,
            // oxlint-disable-next-line t3code/no-global-process-runtime -- junction is a Windows filesystem choice.
            process.platform === "win32" ? "junction" : "dir",
          );
          created = true;
        } catch {
          const staging = NodePath.join(
            target.rootPath,
            `.t3-deploy-${deploymentId}-${process.pid}`,
          );
          cleanupPath = staging;
          await NodeFSP.rm(staging, { recursive: true, force: true });
          await NodeFSP.cp(sourcePath, staging, { recursive: true, dereference: false });
          const stagedScan = await scanSkillFolder(staging);
          if (stagedScan.contentHash !== libraryRecord.contentHash) {
            throw new Error("复制后的技能哈希与中央库记录不一致");
          }
          await NodeFSP.rename(staging, targetPath);
          created = true;
          cleanupPath = targetPath;
          method = "copy";
        }
        const readback = await scanSkillFolder(targetPath);
        if (readback.contentHash !== libraryRecord.contentHash) {
          throw new Error("部署后回读哈希与中央库记录不一致");
        }
        await options.onBeforeRecordWrite?.();
        const record: SkillDeploymentRecord = {
          id: deploymentId,
          libraryRecordId,
          skillName: libraryRecord.name,
          contentHash: libraryRecord.contentHash,
          targetId,
          provider: target.provider,
          scope: target.scope,
          targetRoot: target.rootPath,
          targetPath,
          managedPath: libraryRecord.libraryPath,
          method,
          // @effect-diagnostics-next-line globalDate:off - persisted deployment timestamp.
          deployedAt: new Date().toISOString(),
        };
        await writeDeployments(recordsFile, [...store.records, record]);
        return { ok: true, record };
      } catch (error) {
        const shouldCleanup = created || cleanupPath !== targetPath;
        if (shouldCleanup) {
          try {
            await NodeFSP.rm(cleanupPath, { recursive: true, force: true });
          } catch {
            return {
              ok: false as const,
              error: `部署失败，且本次目标清理失败，请检查残留：${cleanupPath}`,
            };
          }
        }
        return {
          ok: false as const,
          error: error instanceof Error ? `部署失败：${error.message}` : "部署失败",
        };
      }
    })();
    inflight.set(key, task);
    try {
      return await task;
    } finally {
      inflight.delete(key);
    }
  };

  const undeploy = async (deploymentId: string): Promise<SkillUndeployResult> => {
    const key = `undeploy\0${deploymentId}`;
    const existing = inflightUndeploy.get(key);
    if (existing) return existing;
    const task = (async () => {
      const store = await readDeployments(recordsFile);
      const record = store.records.find((candidate) => candidate.id === deploymentId);
      if (!record) return { ok: false as const, error: "部署记录不存在" };
      if (record.method === "adopted") {
        await writeDeployments(
          recordsFile,
          store.records.filter((candidate) => candidate.id !== deploymentId),
        );
        return { ok: true };
      }
      const target = targets.find((candidate) => candidate.id === record.targetId);
      if (!target || target.provider !== record.provider || target.scope !== record.scope) {
        return { ok: false as const, error: "部署目标与记录不一致，已拒绝取消部署" };
      }
      if (
        !NodePath.isAbsolute(record.targetRoot) ||
        !pathInside(record.targetRoot, record.targetPath)
      ) {
        return { ok: false as const, error: "部署记录目标路径越界，已拒绝取消部署" };
      }
      const expectedName = safeSkillDirectoryName(record.skillName);
      if (
        expectedName === undefined ||
        NodePath.normalize(NodePath.join(target.rootPath, expectedName)) !==
          NodePath.normalize(record.targetPath)
      ) {
        return { ok: false as const, error: "部署记录目标路径与目标根不一致" };
      }
      try {
        await assertNoSymlinkParents(record.targetRoot, record.targetPath);
      } catch (error) {
        return {
          ok: false as const,
          error: error instanceof Error ? error.message : "目标父链校验失败",
        };
      }
      let stat;
      try {
        stat = await NodeFSP.lstat(record.targetPath);
      } catch {
        return { ok: false as const, error: "部署目标已缺失，未自动移除部署记录" };
      }
      if (record.method === "junction") {
        if (!stat.isSymbolicLink()) {
          return { ok: false as const, error: "部署目标已不是联接，拒绝自动删除" };
        }
        try {
          const [actual, managed] = await Promise.all([
            NodeFSP.realpath(record.targetPath),
            NodeFSP.realpath(NodePath.join(baseDir, record.managedPath)),
          ]);
          if (actual !== managed)
            return { ok: false as const, error: "联接指向已改变，拒绝自动删除" };
        } catch {
          return { ok: false as const, error: "联接指向无法校验，拒绝自动删除" };
        }
      } else {
        if (!stat.isDirectory() || stat.isSymbolicLink()) {
          return { ok: false as const, error: "部署目标已不是普通目录，拒绝自动删除" };
        }
        const scan = await scanSkillFolder(record.targetPath);
        if (scan.contentHash !== record.contentHash) {
          return { ok: false as const, error: "部署副本哈希已变化，拒绝自动删除" };
        }
      }
      let movedPath: string | null = null;
      try {
        if (record.method === "copy") {
          movedPath = `${record.targetPath}.undeploy-${process.pid}`;
          await NodeFSP.rename(record.targetPath, movedPath);
        } else {
          await NodeFSP.unlink(record.targetPath);
        }
        await options.onBeforeUndeployRecordWrite?.();
        await writeDeployments(
          recordsFile,
          store.records.filter((candidate) => candidate.id !== deploymentId),
        );
        if (movedPath !== null) await NodeFSP.rm(movedPath, { recursive: true, force: true });
        return { ok: true };
      } catch (error) {
        if (record.method === "copy" && movedPath !== null) {
          await NodeFSP.rename(movedPath, record.targetPath).catch(() => undefined);
        } else if (record.method === "junction") {
          await NodeFSP.symlink(
            NodePath.join(baseDir, record.managedPath),
            record.targetPath,
            // oxlint-disable-next-line t3code/no-global-process-runtime -- junction is a Windows filesystem choice.
            process.platform === "win32" ? "junction" : "dir",
          ).catch(() => undefined);
        }
        return {
          ok: false as const,
          error: error instanceof Error ? `取消部署失败：${error.message}` : "取消部署失败",
        };
      }
    })();
    inflightUndeploy.set(key, task);
    try {
      return await task;
    } finally {
      inflightUndeploy.delete(key);
    }
  };

  return {
    deploy,
    adopt,
    undeploy,
    async list(): Promise<ReadonlyArray<SkillDeploymentRecord>> {
      const records = (await readDeployments(recordsFile)).records;
      return await Promise.all(records.map((record) => inspectRecord(record)));
    },
    syncLibraryRecord,
  };
}
