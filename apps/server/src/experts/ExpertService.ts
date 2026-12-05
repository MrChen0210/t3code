// @effect-diagnostics-next-line nodeBuiltinImport:off - joins the store path under baseDir.
import * as NodePath from "node:path";

import { BUILT_IN_EXPERTS } from "@t3tools/contracts";
import type { Expert, ExpertRecentEntry, ExpertSelection, ExpertTeam } from "@t3tools/contracts";

import { createFileExpertStore } from "./expertStore.ts";

/** The built-in experts (code) adapted to the persisted contract shape. */
export function builtinExperts(): Expert[] {
  return BUILT_IN_EXPERTS.map((expert) => ({
    id: expert.id,
    name: expert.name,
    initials: expert.initials,
    icon: expert.icon,
    description: expert.description,
    category: expert.category,
    tags: [...expert.tags],
    instructions: expert.instructions,
    ...(expert.recommendedModel ? { recommendedModel: expert.recommendedModel } : {}),
    ...(expert.skillRefs ? { skillRefs: [...expert.skillRefs] } : {}),
    ...(expert.connectorRefs ? { connectorRefs: [...expert.connectorRefs] } : {}),
    source: "builtin" as const,
    createdAt: expert.createdAt,
    updatedAt: expert.updatedAt,
    ...(expert.lastUsedAt ? { lastUsedAt: expert.lastUsedAt } : {}),
    ...(expert.exclusiveScopes ? { exclusiveScopes: [...expert.exclusiveScopes] } : {}),
  }));
}

// @effect-diagnostics-next-line globalDate:off - persisted custom expert timestamps.
const nowIso = () => new Date().toISOString();

function validateExpert(expert: Expert): string | undefined {
  if (expert.name.trim().length === 0) return "专家名称不能为空";
  if (expert.description.trim().length === 0) return "专家简介不能为空";
  if (expert.category.trim().length === 0) return "专家分类不能为空";
  if (expert.instructions.trim().length === 0) return "专家角色指令不能为空";
  if (expert.initials.trim().length === 0) return "专家头像首字母不能为空";
  return undefined;
}

function validateTeam(team: ExpertTeam): string | undefined {
  if (team.name.trim().length === 0) return "专家团名称不能为空";
  if (team.description.trim().length === 0) return "专家团简介不能为空";
  if (team.memberIds.length === 0) return "专家团至少需要一位成员";
  if (new Set(team.memberIds).size !== team.memberIds.length) return "专家团成员不能重复";
  return undefined;
}

/** Only the existing ServerConfig.baseDir convention may decide the production path. */
export function expertStoreFilePath(baseDir: string): string {
  return NodePath.join(baseDir, "experts.json");
}

export interface ExpertCatalog {
  readonly experts: ReadonlyArray<Expert>;
  readonly teams: ReadonlyArray<ExpertTeam>;
  readonly recent: ReadonlyArray<ExpertRecentEntry>;
  readonly diagnostics: ReadonlyArray<string>;
}

/** Real storage-backed expert service. Reuses the P3-a store; no second storage format. */
export function createExpertService(baseDir: string) {
  const store = createFileExpertStore({
    filePath: expertStoreFilePath(baseDir),
    builtins: builtinExperts(),
  });

  return {
    async catalog(): Promise<ExpertCatalog> {
      const view = await store.load();
      return {
        experts: view.experts,
        teams: view.teams,
        recent: store.recent(),
        diagnostics: view.diagnostics,
      };
    },
    async getTaskSelection(taskId: string): Promise<ExpertSelection | null> {
      await store.load();
      return store.getTaskSelection(taskId);
    },
    async setTaskSelection(
      taskId: string,
      selection: ExpertSelection,
    ): Promise<{ ok: boolean; error?: string }> {
      await store.load();
      const result = await store.setTaskSelection(taskId, selection);
      if (!result.ok) return result;
      // Setting a selection records recent use (expert or team).
      const id = selection.expertId ?? selection.teamId;
      if (id) {
        await store.recordRecent({
          id,
          kind: selection.teamId ? "team" : "expert",
          // @effect-diagnostics-next-line globalDate:off - persisted recent-use timestamp.
          usedAt: new Date().toISOString(),
        });
      }
      return { ok: true };
    },
    async clearTaskSelection(taskId: string): Promise<{ ok: boolean; error?: string }> {
      await store.load();
      return store.setTaskSelection(taskId, null);
    },
    async upsertExpert(expert: Expert): Promise<{ ok: boolean; error?: string }> {
      const invalid = validateExpert(expert);
      if (invalid !== undefined) return { ok: false, error: invalid };
      await store.load();
      return store.upsertExpert({
        ...expert,
        source: "custom",
        updatedAt: nowIso(),
      });
    },
    async deleteExpert(id: string): Promise<{ ok: boolean; error?: string }> {
      await store.load();
      return store.deleteExpert(id);
    },
    async upsertTeam(team: ExpertTeam): Promise<{ ok: boolean; error?: string }> {
      const invalid = validateTeam(team);
      if (invalid !== undefined) return { ok: false, error: invalid };
      await store.load();
      return store.upsertTeam({
        ...team,
        source: "custom",
        updatedAt: nowIso(),
      });
    },
    async deleteTeam(id: string): Promise<{ ok: boolean; error?: string }> {
      await store.load();
      return store.deleteTeam(id);
    },
  };
}
