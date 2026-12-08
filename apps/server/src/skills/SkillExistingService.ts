// @effect-diagnostics nodeBuiltinImport:off - scans user-owned skill roots without following links.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type {
  ServerProvider,
  SkillDeploymentTarget,
  SkillExistingCandidate,
  SkillExistingImportInput,
  SkillExistingImportItem,
  SkillExistingImportResult,
  SkillExistingScanResult,
  SkillExistingSource,
  SkillLibraryRecord,
} from "@t3tools/contracts";

import { createSkillDeploymentService } from "./SkillDeploymentService.ts";
import { createSkillLibraryService, scanSkillFolder } from "./SkillLibraryService.ts";
import { installSkillSource } from "./SkillInstallService.ts";

const MAX_SCAN_DIRECTORIES = 4_000;
const MAX_SCAN_DEPTH = 8;
const SKIP_DIRECTORIES = new Set([".git", "node_modules", "target", "dist", "build", ".venv"]);

interface DiscoveredSkill {
  readonly scan: Awaited<ReturnType<typeof scanSkillFolder>>;
  readonly source: SkillExistingSource;
}

function skillFolderFromPath(skillPath: string): string {
  const normalized = NodePath.normalize(skillPath);
  return NodePath.basename(normalized).toLowerCase() === "skill.md"
    ? NodePath.dirname(normalized)
    : normalized;
}

function pathKey(value: string): string {
  return NodePath.normalize(value).toLowerCase();
}

function targetForProvider(
  targets: ReadonlyArray<SkillDeploymentTarget>,
  provider: string,
): ReadonlyArray<SkillDeploymentTarget> {
  return targets.filter((target) => target.provider === provider && target.available);
}

function sourceFromTarget(target: SkillDeploymentTarget, path: string): SkillExistingSource {
  return {
    provider: target.provider,
    label: target.displayName ?? target.provider,
    path,
    scope: target.scope,
    targetId: target.id,
  };
}

async function scanRootSkills(input: {
  readonly target: SkillDeploymentTarget;
  readonly seenRoots: Set<string>;
  readonly discovered: DiscoveredSkill[];
  readonly diagnostics: string[];
}): Promise<number> {
  const rootPath = input.target.rootPath;
  let root: string;
  try {
    root = await NodeFSP.realpath(rootPath);
    const stat = await NodeFSP.lstat(root);
    if (!stat.isDirectory()) return 0;
  } catch {
    return 0;
  }
  if (input.seenRoots.has(pathKey(root))) return 0;
  input.seenRoots.add(pathKey(root));
  let directories = 0;
  let skipped = 0;
  const visit = async (directory: string, depth: number): Promise<void> => {
    if (directories >= MAX_SCAN_DIRECTORIES) return;
    directories += 1;
    const entries = await NodeFSP.readdir(directory, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (directories >= MAX_SCAN_DIRECTORIES) return;
      const full = NodePath.join(directory, entry.name);
      let stat;
      try {
        stat = await NodeFSP.lstat(full);
      } catch {
        skipped += 1;
        continue;
      }
      if (stat.isSymbolicLink()) {
        // Skills-manager and managed installers routinely junction a skill folder into an
        // Agent root. Follow only a linked skill directory (never a linked collection), and let
        // scanSkillFolder validate the real root and reject links inside it.
        try {
          const linked = await NodeFSP.stat(full);
          if (linked.isDirectory()) {
            const scan = await scanSkillFolder(full);
            input.discovered.push({
              scan,
              source: sourceFromTarget(input.target, full),
            });
          } else {
            skipped += 1;
          }
        } catch {
          skipped += 1;
        }
        continue;
      }
      if (stat.isDirectory()) {
        if (SKIP_DIRECTORIES.has(entry.name)) continue;
        const skillFile = NodePath.join(full, "SKILL.md");
        try {
          const skillStat = await NodeFSP.lstat(skillFile);
          if (skillStat.isFile() && !skillStat.isSymbolicLink()) {
            try {
              const scan = await scanSkillFolder(full);
              input.discovered.push({
                scan,
                source: sourceFromTarget(input.target, full),
              });
            } catch {
              skipped += 1;
            }
            continue;
          }
        } catch {
          // Not a skill folder; continue into its children.
        }
        if (depth < MAX_SCAN_DEPTH) await visit(full, depth + 1);
        continue;
      }
    }
  };
  await visit(root, 0);
  return skipped;
}

export async function scanExistingSkills(input: {
  readonly baseDir: string;
  readonly targets: ReadonlyArray<SkillDeploymentTarget>;
  readonly providers: ReadonlyArray<ServerProvider>;
}): Promise<SkillExistingScanResult> {
  const discovered: DiscoveredSkill[] = [];
  const diagnostics: string[] = [];
  const seenRoots = new Set<string>();
  let skipped = 0;
  let errors = 0;

  for (const target of input.targets) {
    if (!target.available || target.rootPath.length === 0) continue;
    try {
      skipped += await scanRootSkills({ target, seenRoots, discovered, diagnostics });
    } catch {
      errors += 1;
      diagnostics.push(`无法扫描技能根：${target.rootPath}`);
    }
  }

  const seenSources = new Set<string>();
  for (const provider of input.providers) {
    const providerKey = String(provider.instanceId);
    const providerTargets = targetForProvider(input.targets, providerKey);
    const skills = [
      ...provider.skills,
      ...(provider.workspaceSnapshots ?? []).flatMap((snapshot) => snapshot.skills),
    ];
    for (const skill of skills) {
      const folder = skillFolderFromPath(skill.path);
      const sourceKey = `${providerKey}\0${pathKey(folder)}`;
      if (seenSources.has(sourceKey)) continue;
      seenSources.add(sourceKey);
      const target = providerTargets.find(
        (candidate) =>
          candidate.rootPath.length > 0 &&
          (pathKey(folder) === pathKey(candidate.rootPath) ||
            pathKey(folder).startsWith(pathKey(candidate.rootPath) + NodePath.sep)),
      );
      const source: SkillExistingSource = target
        ? sourceFromTarget(target, folder)
        : {
            provider: providerKey,
            label: provider.displayName ?? providerKey,
            path: folder,
            scope: skill.scope === "project" || skill.scope === "repo" ? "project" : "global",
            targetId: `${providerKey}.${skill.scope === "project" || skill.scope === "repo" ? "project" : "global"}.existing.${NodeCrypto.createHash("sha256").update(folder).digest("hex").slice(0, 12)}`,
          };
      try {
        const scan = await scanSkillFolder(folder);
        discovered.push({ scan, source });
      } catch {
        skipped += 1;
        diagnostics.push(`无法读取技能：${folder}`);
      }
    }
  }

  const library = createSkillLibraryService(input.baseDir);
  const records = (await library.list()).records;
  const byPath = new Map<string, DiscoveredSkill>();
  for (const skill of discovered) {
    const key = pathKey(skill.source.path);
    if (!byPath.has(key)) byPath.set(key, skill);
  }
  const groups = new Map<string, DiscoveredSkill[]>();
  for (const skill of byPath.values()) {
    const group = groups.get(skill.scan.contentHash) ?? [];
    group.push(skill);
    groups.set(skill.scan.contentHash, group);
  }

  const candidates: SkillExistingCandidate[] = [];
  let newCount = 0;
  let duplicateCount = 0;
  let nameConflictCount = 0;
  for (const [contentHash, group] of groups) {
    const first = group[0]!;
    const duplicate = records.find((record) => record.contentHash === contentHash);
    const normalizedName = first.scan.name.trim().toLowerCase();
    const nameConflict =
      duplicate === undefined
        ? records.find(
            (record) =>
              record.contentHash !== contentHash &&
              record.name.trim().toLowerCase() === normalizedName,
          )
        : undefined;
    const status =
      duplicate !== undefined ? "duplicate" : nameConflict !== undefined ? "name-conflict" : "new";
    if (status === "new") newCount += 1;
    if (status === "duplicate") duplicateCount += 1;
    if (status === "name-conflict") nameConflictCount += 1;
    const sources = [
      ...new Map(
        group.map((skill) => [
          `${skill.source.provider}\0${pathKey(skill.source.path)}`,
          skill.source,
        ]),
      ).values(),
    ];
    candidates.push({
      key: contentHash,
      name: first.scan.name,
      description: first.scan.description,
      contentHash,
      fileCount: first.scan.files.length,
      totalBytes: first.scan.totalBytes,
      scriptCount: first.scan.scriptCount,
      binaryCount: first.scan.binaryCount,
      status,
      ...(duplicate === undefined ? {} : { duplicateRecordId: duplicate.id }),
      ...(nameConflict === undefined
        ? {}
        : { conflictRecordId: nameConflict.id, conflictName: nameConflict.name }),
      sources,
    });
  }
  // The same display name from two Agents with different content is a conflict even before
  // either one reaches the library; the caller must choose keep, replace, or rename explicitly.
  const hashesByName = new Map<string, Set<string>>();
  for (const candidate of candidates) {
    const key = candidate.name.trim().toLowerCase();
    const hashes = hashesByName.get(key) ?? new Set<string>();
    hashes.add(candidate.contentHash);
    hashesByName.set(key, hashes);
  }
  const finalized = candidates.map((candidate) =>
    candidate.status !== "duplicate" &&
    (hashesByName.get(candidate.name.trim().toLowerCase())?.size ?? 0) > 1
      ? {
          ...candidate,
          status: "name-conflict" as const,
          conflictName: candidate.name,
        }
      : candidate,
  );
  newCount = finalized.filter((candidate) => candidate.status === "new").length;
  duplicateCount = finalized.filter((candidate) => candidate.status === "duplicate").length;
  nameConflictCount = finalized.filter((candidate) => candidate.status === "name-conflict").length;
  finalized.sort(
    (left, right) => left.name.localeCompare(right.name) || left.key.localeCompare(right.key),
  );
  return {
    ok: true,
    candidates: finalized,
    summary: {
      sources: discovered.length,
      candidates: finalized.length,
      new: newCount,
      duplicate: duplicateCount,
      nameConflict: nameConflictCount,
      skipped,
      errors,
    },
    diagnostics: diagnostics.slice(0, 20),
  };
}

function sourceRecord(source: SkillExistingSource) {
  return {
    provider: source.provider,
    label: source.label,
    path: source.path,
    scope: source.scope,
    targetId: source.targetId,
  };
}

export async function importExistingSkills(input: {
  readonly baseDir: string;
  readonly targets: ReadonlyArray<SkillDeploymentTarget>;
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly selections: SkillExistingImportInput["selections"];
}): Promise<SkillExistingImportResult> {
  const scan = await scanExistingSkills(input);
  if (!scan.ok) {
    return {
      ok: false,
      items: [],
      imported: 0,
      assigned: 0,
      duplicates: 0,
      skipped: 0,
      failed: 0,
      ...(scan.error === undefined ? {} : { error: scan.error }),
    };
  }
  const byKey = new Map(scan.candidates.map((candidate) => [candidate.key, candidate]));
  const library = createSkillLibraryService(input.baseDir);
  const deployments = createSkillDeploymentService(input.baseDir, input.targets);
  const items: SkillExistingImportItem[] = [];
  let imported = 0;
  let assigned = 0;
  let duplicates = 0;
  let skipped = 0;
  let failed = 0;

  const annotateRecordSources = async (
    recordId: string,
    sources: ReadonlyArray<SkillExistingSource>,
  ): Promise<void> => {
    const primary = sources[0];
    if (!primary) return;
    await library.annotateSource(recordId, {
      sourceAgent: primary.provider,
      sourceAgentLabel: primary.label,
      sourceScope: primary.scope,
      sourceAgents: sources.map(sourceRecord),
    });
  };

  const adoptSources = async (
    recordId: string,
    sources: ReadonlyArray<SkillExistingSource>,
  ): Promise<{ assigned: number; errors: ReadonlyArray<string> }> => {
    let adopted = 0;
    const errors: string[] = [];
    for (const source of sources) {
      const result = await deployments.adopt({
        libraryRecordId: recordId,
        source: {
          provider: source.provider,
          scope: source.scope,
          targetId: source.targetId,
          targetRoot: NodePath.dirname(source.path),
          path: source.path,
        },
      });
      if (result.ok) {
        if (result.record?.id.startsWith("adopt.")) adopted += 1;
      } else {
        errors.push(`${source.label}: ${result.error ?? "登记失败"}`);
      }
    }
    return { assigned: adopted, errors };
  };

  for (const selection of input.selections) {
    const candidate = byKey.get(selection.key);
    if (!candidate) {
      failed += 1;
      items.push({
        key: selection.key,
        name: selection.key,
        status: "failed",
        error: "技能已变化或不存在，请重新扫描",
      });
      continue;
    }
    if (candidate.status === "duplicate") {
      const recordId = candidate.duplicateRecordId;
      if (!recordId) {
        skipped += 1;
        items.push({ key: candidate.key, name: candidate.name, status: "skipped" });
        continue;
      }
      await annotateRecordSources(recordId, candidate.sources);
      const result = await adoptSources(recordId, candidate.sources);
      assigned += result.assigned;
      if (result.errors.length > 0) {
        failed += 1;
        items.push({
          key: candidate.key,
          name: candidate.name,
          status: "failed",
          recordId,
          error: result.errors.join("; "),
        });
      } else {
        duplicates += 1;
        items.push({
          key: candidate.key,
          name: candidate.name,
          status: result.assigned > 0 ? "assigned" : "duplicate",
          recordId,
        });
      }
      continue;
    }
    if (candidate.status === "name-conflict" && (selection.policy ?? "keep") === "keep") {
      skipped += 1;
      items.push({
        key: candidate.key,
        name: candidate.name,
        status: "skipped",
        error: `同名技能已存在：${candidate.conflictName ?? candidate.conflictRecordId}`,
      });
      continue;
    }
    const first = candidate.sources[0];
    if (!first) {
      failed += 1;
      items.push({
        key: candidate.key,
        name: candidate.name,
        status: "failed",
        error: "没有可导入来源",
      });
      continue;
    }
    let sourcePath = first.path;
    let renameCleanup: (() => Promise<void>) | undefined;
    const intraNameConflict =
      candidate.status === "name-conflict" && candidate.conflictRecordId === undefined;
    if (intraNameConflict && selection.policy === "rename") {
      const renameTo =
        selection.renameTo?.trim() || `${candidate.name}-${candidate.contentHash.slice(0, 8)}`;
      try {
        const temporaryRoot = await NodeFSP.mkdtemp(
          NodePath.join(NodeOS.tmpdir(), "t3-skill-existing-rename-"),
        );
        const temporary = NodePath.join(temporaryRoot, "skill");
        const realSource = await NodeFSP.realpath(first.path);
        await NodeFSP.cp(realSource, temporary, { recursive: true, dereference: true });
        const skillFile = NodePath.join(temporary, "SKILL.md");
        const skillText = await NodeFSP.readFile(skillFile, "utf8");
        const nextText = skillText.replace(/^name:\s*.*$/mu, `name: ${renameTo}`);
        if (nextText === skillText) throw new Error("技能无法改名");
        await NodeFSP.writeFile(skillFile, nextText, "utf8");
        sourcePath = temporary;
        renameCleanup = async () =>
          NodeFSP.rm(temporaryRoot, { recursive: true, force: true }).catch(() => undefined);
      } catch (error) {
        failed += 1;
        items.push({
          key: candidate.key,
          name: candidate.name,
          status: "failed",
          error: error instanceof Error ? error.message : "技能改名失败",
        });
        continue;
      }
    }
    let installed: Awaited<ReturnType<typeof installSkillSource>>;
    try {
      installed = await installSkillSource(input.baseDir, {
        source: { kind: "folder", path: sourcePath },
        ...(intraNameConflict
          ? {}
          : selection.policy === undefined
            ? {}
            : { conflictPolicy: selection.policy }),
        ...(intraNameConflict || selection.renameTo === undefined
          ? candidate.status === "name-conflict" &&
            selection.policy === "rename" &&
            !intraNameConflict
            ? { renameTo: `${candidate.name}-${candidate.contentHash.slice(0, 8)}` }
            : {}
          : { renameTo: selection.renameTo }),
      });
    } finally {
      await renameCleanup?.();
    }
    if (!installed.ok || !installed.record) {
      failed += 1;
      items.push({
        key: candidate.key,
        name: candidate.name,
        status: "failed",
        error: installed.error ?? "导入失败",
      });
      continue;
    }
    const record: SkillLibraryRecord = installed.record;
    if (installed.duplicate === true) {
      await annotateRecordSources(record.id, candidate.sources);
      const result = await adoptSources(record.id, candidate.sources);
      assigned += result.assigned;
      if (result.errors.length > 0) {
        failed += 1;
        items.push({
          key: candidate.key,
          name: candidate.name,
          status: "failed",
          recordId: record.id,
          error: result.errors.join("; "),
        });
      } else {
        duplicates += 1;
        items.push({
          key: candidate.key,
          name: candidate.name,
          status: result.assigned > 0 ? "assigned" : "duplicate",
          recordId: record.id,
        });
      }
      continue;
    }
    await annotateRecordSources(record.id, candidate.sources);
    if (candidate.status === "name-conflict" && selection.policy === "rename") {
      // The central record was deliberately renamed. The original Agent folder keeps its old
      // name, so registering it against the renamed record would be a false assignment.
      imported += 1;
      items.push({
        key: candidate.key,
        name: candidate.name,
        status: "imported",
        recordId: record.id,
      });
      continue;
    }
    const result = await adoptSources(record.id, candidate.sources);
    assigned += result.assigned;
    if (result.errors.length > 0) {
      failed += 1;
      items.push({
        key: candidate.key,
        name: candidate.name,
        status: "failed",
        recordId: record.id,
        error: `已导入中央库，但分配失败：${result.errors.join("; ")}`,
      });
    } else {
      imported += 1;
      items.push({
        key: candidate.key,
        name: candidate.name,
        status: "imported",
        recordId: record.id,
      });
    }
  }

  return {
    ok: failed === 0,
    items,
    imported,
    assigned,
    duplicates,
    skipped,
    failed,
  };
}
