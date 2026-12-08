// @effect-diagnostics nodeBuiltinImport:off - path normalization only; no filesystem access.
import * as NodePath from "node:path";

import type { SkillDeploymentTarget } from "@t3tools/contracts";

export interface ResolvedSkillRoot {
  readonly directory: string;
  readonly scope: "user" | "project";
  readonly source: string;
}

export interface SkillDeploymentTargetInput {
  readonly provider: string;
  readonly displayName?: string | undefined;
  readonly driverKind?: string | undefined;
  readonly roots?: ReadonlyArray<ResolvedSkillRoot> | undefined;
  /** True when the provider's discovery code declares project-scoped roots. */
  readonly supportsProjectScope?: boolean | undefined;
}

function normalizedRoot(rootPath: string): string {
  return NodePath.normalize(rootPath);
}

function makeId(
  provider: string,
  scope: "global" | "project",
  source: string,
  index: number,
): string {
  const suffix = source.replaceAll(/[^A-Za-z0-9_-]/g, "-").toLowerCase();
  return `${provider}.${scope}.${suffix}.${index}`;
}

/**
 * Assembles deployment candidates from roots resolved by provider discovery code.
 * No filesystem access, no directory creation, no writability claim.
 */
export function buildSkillDeploymentTargets(
  inputs: ReadonlyArray<SkillDeploymentTargetInput>,
): ReadonlyArray<SkillDeploymentTarget> {
  const targets: SkillDeploymentTarget[] = [];
  const seen = new Set<string>();
  for (const input of inputs) {
    const roots = input.roots ?? [];
    const projectRoots = roots.filter((root) => root.scope === "project");
    const hasProjectPlaceholder = input.supportsProjectScope === true && projectRoots.length === 0;
    if (roots.length === 0) {
      const id = `${input.provider}.global.unavailable.0`;
      if (!seen.has(id)) {
        seen.add(id);
        targets.push({
          id,
          provider: input.provider,
          ...(input.displayName === undefined ? {} : { displayName: input.displayName }),
          ...(input.driverKind === undefined ? {} : { driverKind: input.driverKind }),
          scope: "global",
          rootPath: "",
          available: false,
          reason: "未提供该提供方的技能配置，无法解析全局技能根",
        });
      }
      if (input.supportsProjectScope === true) {
        const projectId = `${input.provider}.project.unavailable.0`;
        if (!seen.has(projectId)) {
          seen.add(projectId);
          targets.push({
            id: projectId,
            provider: input.provider,
            ...(input.displayName === undefined ? {} : { displayName: input.displayName }),
            ...(input.driverKind === undefined ? {} : { driverKind: input.driverKind }),
            scope: "project",
            rootPath: "",
            available: false,
            reason: "缺少项目工作目录，无法解析项目技能根",
          });
        }
      }
      continue;
    }
    const sourceCounts = new Map<string, number>();
    for (const root of roots) {
      const sourceIndex = sourceCounts.get(root.source) ?? 0;
      sourceCounts.set(root.source, sourceIndex + 1);
      const normalized = normalizedRoot(root.directory);
      const absolute = NodePath.isAbsolute(normalized);
      const scope = root.scope === "project" ? "project" : "global";
      const id = makeId(input.provider, scope, root.source, sourceIndex);
      const dedupeKey = `${input.provider}\0${scope}\0${normalized.toLowerCase()}`;
      if (seen.has(id) || seen.has(dedupeKey)) continue;
      seen.add(id);
      seen.add(dedupeKey);
      targets.push({
        id,
        provider: input.provider,
        ...(input.displayName === undefined ? {} : { displayName: input.displayName }),
        ...(input.driverKind === undefined ? {} : { driverKind: input.driverKind }),
        scope,
        rootPath: normalized,
        available: absolute,
        reason: absolute ? "" : "技能根不是绝对路径，已拒绝作为部署目标",
      });
    }
    if (hasProjectPlaceholder) {
      const id = `${input.provider}.project.unavailable.0`;
      if (!seen.has(id)) {
        seen.add(id);
        targets.push({
          id,
          provider: input.provider,
          ...(input.displayName === undefined ? {} : { displayName: input.displayName }),
          ...(input.driverKind === undefined ? {} : { driverKind: input.driverKind }),
          scope: "project",
          rootPath: "",
          available: false,
          reason: "缺少项目工作目录，无法解析项目技能根",
        });
      }
    }
  }
  return targets;
}

/** Only an id may be supplied by a client; root paths stay server-resolved. */
export function findSkillDeploymentTarget(
  targets: ReadonlyArray<SkillDeploymentTarget>,
  id: string,
): SkillDeploymentTarget | undefined {
  return targets.find((target) => target.id === id);
}
