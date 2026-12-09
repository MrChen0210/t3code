// @effect-diagnostics-next-line nodeBuiltinImport:off - atomic JSON persistence needs raw fs.
import * as NodeFSP from "node:fs/promises";
// @effect-diagnostics-next-line nodeBuiltinImport:off - builds the store file path.
import * as NodePath from "node:path";

import type { Expert, ExpertRecentEntry, ExpertSelection, ExpertTeam } from "@t3tools/contracts";
import { EXPERT_STORE_VERSION } from "@t3tools/contracts";

/**
 * Expert persistence: sanitises stored custom experts/teams/selections/recent use, merges them
 * with built-ins, and writes atomically. Built-in experts are code, never stored. The store
 * tolerates old, partial or corrupt files and keeps a diagnostic instead of failing to load.
 */

export interface ExpertStoreState {
  readonly version: number;
  readonly experts: ReadonlyArray<Expert>;
  readonly teams: ReadonlyArray<ExpertTeam>;
  readonly selections: Readonly<Record<string, ExpertSelection>>;
  readonly recent: ReadonlyArray<ExpertRecentEntry>;
  /** Unknown top-level keys from a newer/older build, preserved verbatim across saves. */
  readonly extra: Readonly<Record<string, unknown>>;
}

const ICONS = new Set(["agent", "system", "web", "stack", "review", "research"]);
const RECENT_CAP = 20;
const KNOWN_KEYS = new Set(["version", "experts", "teams", "selections", "recent"]);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const nonEmpty = (value: unknown): value is string =>
  typeof value === "string" && value.trim().length > 0;
const stringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === "string");

export function emptyStoreState(): ExpertStoreState {
  return {
    version: EXPERT_STORE_VERSION,
    experts: [],
    teams: [],
    selections: {},
    recent: [],
    extra: {},
  };
}

function validExpert(value: unknown): value is Expert {
  if (!isRecord(value)) return false;
  return (
    nonEmpty(value.id) &&
    nonEmpty(value.name) &&
    typeof value.initials === "string" &&
    typeof value.icon === "string" &&
    ICONS.has(value.icon) &&
    nonEmpty(value.description) &&
    nonEmpty(value.category) &&
    stringArray(value.tags) &&
    nonEmpty(value.instructions) &&
    (value.source === "custom" || value.source === "builtin") &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string" &&
    (value.recommendedModel === undefined || typeof value.recommendedModel === "string") &&
    (value.skillRefs === undefined || stringArray(value.skillRefs)) &&
    (value.connectorRefs === undefined || stringArray(value.connectorRefs)) &&
    (value.lastUsedAt === undefined || typeof value.lastUsedAt === "string") &&
    (value.exclusiveScopes === undefined || stringArray(value.exclusiveScopes))
  );
}

function validTeam(value: unknown): value is ExpertTeam {
  if (!isRecord(value)) return false;
  return (
    nonEmpty(value.id) &&
    nonEmpty(value.name) &&
    typeof value.description === "string" &&
    stringArray(value.memberIds) &&
    (value.source === "custom" || value.source === "builtin") &&
    typeof value.createdAt === "string" &&
    typeof value.updatedAt === "string"
  );
}

function validSelection(value: unknown): value is ExpertSelection {
  if (!isRecord(value)) return false;
  const hasExpert = value.expertId === undefined || typeof value.expertId === "string";
  const hasTeam = value.teamId === undefined || typeof value.teamId === "string";
  const exclusive = (value.expertId === undefined) !== (value.teamId === undefined);
  return hasExpert && hasTeam && exclusive;
}

function dedupe<T extends { readonly id: string }>(
  items: ReadonlyArray<T>,
  label: string,
  diag: string[],
): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    if (seen.has(item.id)) {
      diag.push(`dropped duplicate ${label} id "${item.id}"`);
      continue;
    }
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

/** Tolerant parse of arbitrary stored JSON into a usable state; never throws. */
export function sanitizeStore(raw: unknown): { state: ExpertStoreState; diagnostics: string[] } {
  const diagnostics: string[] = [];
  if (!isRecord(raw)) {
    diagnostics.push("expert store is not an object; starting empty");
    return { state: emptyStoreState(), diagnostics };
  }
  const version =
    typeof raw.version === "number" && Number.isInteger(raw.version) && raw.version > 0
      ? raw.version
      : EXPERT_STORE_VERSION;
  const extra: Record<string, unknown> = {};
  for (const key of Object.keys(raw)) if (!KNOWN_KEYS.has(key)) extra[key] = raw[key];

  const experts = dedupe(
    (Array.isArray(raw.experts) ? raw.experts : []).filter((value): value is Expert => {
      if (!validExpert(value)) {
        diagnostics.push("dropped an invalid stored expert");
        return false;
      }
      if (value.source !== "custom") {
        diagnostics.push(`dropped stored expert "${value.id}" with non-custom source`);
        return false;
      }
      return true;
    }),
    "expert",
    diagnostics,
  );

  const teams = dedupe(
    (Array.isArray(raw.teams) ? raw.teams : []).filter((value): value is ExpertTeam => {
      if (!validTeam(value) || value.source !== "custom") {
        diagnostics.push("dropped an invalid stored team");
        return false;
      }
      return true;
    }),
    "team",
    diagnostics,
  ).map((team) => {
    // Dedupe members but keep ids that may be built-ins; existence is checked after merge.
    const members: string[] = [];
    for (const memberId of team.memberIds) {
      if (members.includes(memberId)) {
        diagnostics.push(`team "${team.id}" dropped duplicate member "${memberId}"`);
        continue;
      }
      members.push(memberId);
    }
    return { ...team, memberIds: members };
  });

  const selections: Record<string, ExpertSelection> = {};
  if (isRecord(raw.selections)) {
    for (const [taskId, value] of Object.entries(raw.selections)) {
      // Structural validity only; dangling ids are resolved after merging with built-ins.
      if (!validSelection(value)) {
        diagnostics.push(`dropped invalid selection for task "${taskId}"`);
        continue;
      }
      selections[taskId] = value;
    }
  }

  const recentMap = new Map<string, ExpertRecentEntry>();
  for (const entry of Array.isArray(raw.recent) ? raw.recent : []) {
    if (!isRecord(entry) || !nonEmpty(entry.id) || typeof entry.usedAt !== "string") {
      diagnostics.push("dropped invalid recent-use entry");
      continue;
    }
    if (entry.kind !== "expert" && entry.kind !== "team") {
      diagnostics.push("dropped recent-use entry with invalid kind");
      continue;
    }
    const key = `${entry.kind}:${entry.id}`;
    const count =
      typeof entry.count === "number" && Number.isFinite(entry.count) && entry.count > 0
        ? Math.floor(entry.count)
        : undefined;
    const existing = recentMap.get(key);
    if (!existing || existing.usedAt < entry.usedAt) {
      recentMap.set(key, {
        id: entry.id,
        kind: entry.kind,
        usedAt: entry.usedAt,
        ...(count === undefined ? {} : { count }),
      });
    }
  }
  const recent = [...recentMap.values()]
    .sort((a, b) => (a.usedAt < b.usedAt ? 1 : -1))
    .slice(0, RECENT_CAP);

  return { state: { version, experts, teams, selections, recent, extra }, diagnostics };
}

/** Merge built-ins (code) with custom (stored); a built-in id always wins. */
export function mergeExperts(
  builtins: ReadonlyArray<Expert>,
  custom: ReadonlyArray<Expert>,
): { experts: Expert[]; diagnostics: string[] } {
  const diagnostics: string[] = [];
  const seen = new Set(builtins.map((expert) => expert.id));
  const experts = [...builtins];
  for (const expert of custom) {
    if (seen.has(expert.id)) {
      diagnostics.push(`stored expert "${expert.id}" collides with a built-in id and was ignored`);
      continue;
    }
    seen.add(expert.id);
    experts.push(expert);
  }
  return { experts, diagnostics };
}

// @effect-diagnostics-next-line globalDate:off - ISO timestamp for persisted records.
const nowIso = () => new Date().toISOString();

export function upsertCustomExpert(
  state: ExpertStoreState,
  input: Expert,
  builtinIds: ReadonlySet<string>,
): { state: ExpertStoreState; error?: string } {
  if (builtinIds.has(input.id)) return { state, error: "built-in experts cannot be edited" };
  if (input.source !== "custom") return { state, error: "stored experts must be custom" };
  const exists = state.experts.some((expert) => expert.id === input.id);
  const next = { ...input, updatedAt: input.updatedAt || nowIso() };
  const experts = exists
    ? state.experts.map((expert) => (expert.id === input.id ? next : expert))
    : [...state.experts, next];
  return { state: { ...state, experts } };
}

export function deleteCustomExpert(
  state: ExpertStoreState,
  id: string,
  builtinIds: ReadonlySet<string>,
): { state: ExpertStoreState; error?: string; diagnostics: string[] } {
  if (builtinIds.has(id))
    return { state, error: "built-in experts cannot be deleted", diagnostics: [] };
  const diagnostics: string[] = [];
  const experts = state.experts.filter((expert) => expert.id !== id);
  if (experts.length === state.experts.length)
    return { state, error: "expert not found", diagnostics };
  const teams = state.teams
    .map((team) => {
      if (!team.memberIds.includes(id)) return team;
      const memberIds = team.memberIds.filter((memberId) => memberId !== id);
      diagnostics.push(`removed member "${id}" from team "${team.id}"`);
      return { ...team, memberIds, updatedAt: nowIso() };
    })
    .filter((team) => {
      if (team.memberIds.length > 0) return true;
      diagnostics.push(`deleted now-empty team "${team.id}"`);
      return false;
    });
  const keptTeamIds = new Set(teams.map((team) => team.id));
  const selections: Record<string, ExpertSelection> = {};
  for (const [taskId, selection] of Object.entries(state.selections)) {
    if (selection.expertId === id || (selection.teamId && !keptTeamIds.has(selection.teamId))) {
      diagnostics.push(`cleared selection for task "${taskId}"`);
      continue;
    }
    selections[taskId] = selection;
  }
  const recent = state.recent.filter(
    (entry) =>
      !(entry.kind === "expert" && entry.id === id) &&
      !(entry.kind === "team" && !keptTeamIds.has(entry.id)),
  );
  return { state: { ...state, experts, teams, selections, recent }, diagnostics };
}

export function duplicateBuiltinAsCustom(
  builtins: ReadonlyArray<Expert>,
  builtinId: string,
  newId: string,
): Expert | undefined {
  const builtin = builtins.find((expert) => expert.id === builtinId);
  if (!builtin) return undefined;
  const timestamp = nowIso();
  return {
    ...builtin,
    id: newId,
    source: "custom",
    createdAt: timestamp,
    updatedAt: timestamp,
    lastUsedAt: undefined,
  };
}

export function setTaskSelection(
  state: ExpertStoreState,
  taskId: string,
  selection: ExpertSelection | null,
  validExpertIds: ReadonlySet<string>,
  validTeamIds: ReadonlySet<string>,
): { state: ExpertStoreState; error?: string } {
  const selections = { ...state.selections };
  if (selection === null) {
    delete selections[taskId];
    return { state: { ...state, selections } };
  }
  if (selection.expertId !== undefined && selection.teamId !== undefined)
    return { state, error: "a task selects an expert or a team, not both" };
  if (selection.expertId !== undefined && !validExpertIds.has(selection.expertId))
    return { state, error: "unknown expert" };
  if (selection.teamId !== undefined && !validTeamIds.has(selection.teamId))
    return { state, error: "unknown team" };
  selections[taskId] = selection;
  return { state: { ...state, selections } };
}

export function recordRecent(state: ExpertStoreState, entry: ExpertRecentEntry): ExpertStoreState {
  const key = `${entry.kind}:${entry.id}`;
  const previous = state.recent.find((current) => `${current.kind}:${current.id}` === key);
  const count = (previous?.count ?? (previous === undefined ? 0 : 1)) + 1;
  const rest = state.recent.filter((current) => `${current.kind}:${current.id}` !== key);
  const recent = [{ ...entry, count }, ...rest]
    .sort((a, b) => (a.usedAt < b.usedAt ? 1 : -1))
    .slice(0, RECENT_CAP);
  return { ...state, recent };
}

export interface FileExpertStoreOptions {
  readonly filePath: string;
  readonly builtins: ReadonlyArray<Expert>;
}

export interface ExpertStoreView {
  readonly experts: ReadonlyArray<Expert>;
  readonly teams: ReadonlyArray<ExpertTeam>;
  readonly diagnostics: ReadonlyArray<string>;
}

/** File-backed store with atomic writes and tolerant loading for restart/upgrade scenarios. */
export function createFileExpertStore(options: FileExpertStoreOptions) {
  const builtinIds = new Set(options.builtins.map((expert) => expert.id));
  let state: ExpertStoreState = emptyStoreState();
  let diagnostics: string[] = [];

  const mergedIds = () => new Set([...builtinIds, ...state.experts.map((expert) => expert.id)]);

  async function load(): Promise<ExpertStoreView> {
    let raw: unknown;
    try {
      raw = JSON.parse(await NodeFSP.readFile(options.filePath, "utf8"));
    } catch {
      raw = undefined;
    }
    const parsed = sanitizeStore(raw);
    state = parsed.state;
    diagnostics = parsed.diagnostics;
    // Validate team members and selections against built-ins too (not just stored experts).
    const ids = mergedIds();
    state = {
      ...state,
      teams: state.teams.map((team) => {
        const memberIds = team.memberIds.filter((id) => ids.has(id));
        if (memberIds.length !== team.memberIds.length)
          diagnostics.push(`team "${team.id}" dropped members missing after merge`);
        return { ...team, memberIds };
      }),
    };
    const teamIds = new Set(state.teams.map((team) => team.id));
    const selections: Record<string, ExpertSelection> = {};
    for (const [taskId, selection] of Object.entries(state.selections)) {
      if (selection.expertId !== undefined && !ids.has(selection.expertId)) continue;
      if (selection.teamId !== undefined && !teamIds.has(selection.teamId)) continue;
      selections[taskId] = selection;
    }
    state = { ...state, selections };
    return view();
  }

  function view(): ExpertStoreView {
    const merged = mergeExperts(options.builtins, state.experts);
    return {
      experts: merged.experts,
      teams: state.teams,
      diagnostics: [...diagnostics, ...merged.diagnostics],
    };
  }

  async function persist(): Promise<void> {
    const payload = {
      ...state.extra,
      version: EXPERT_STORE_VERSION,
      experts: state.experts,
      teams: state.teams,
      selections: state.selections,
      recent: state.recent,
    };
    const tmp = `${options.filePath}.tmp-${process.pid}`;
    await NodeFSP.mkdir(NodePath.dirname(tmp), { recursive: true });
    await NodeFSP.writeFile(tmp, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
    await NodeFSP.rename(tmp, options.filePath);
  }

  return {
    load,
    view,
    recent(): ReadonlyArray<ExpertRecentEntry> {
      return state.recent;
    },
    async getTaskSelection(taskId: string): Promise<ExpertSelection | null> {
      return state.selections[taskId] ?? null;
    },
    async setTaskSelection(
      taskId: string,
      selection: ExpertSelection | null,
    ): Promise<{ ok: boolean; error?: string }> {
      const teamIds = new Set(state.teams.map((team) => team.id));
      const result = setTaskSelection(state, taskId, selection, mergedIds(), teamIds);
      if (result.error) return { ok: false, error: result.error };
      state = result.state;
      await persist();
      return { ok: true };
    },
    async upsertExpert(input: Expert): Promise<{ ok: boolean; error?: string }> {
      const result = upsertCustomExpert(state, input, builtinIds);
      if (result.error) return { ok: false, error: result.error };
      state = result.state;
      await persist();
      return { ok: true };
    },
    async deleteExpert(id: string): Promise<{ ok: boolean; error?: string }> {
      const result = deleteCustomExpert(state, id, builtinIds);
      if (result.error) return { ok: false, error: result.error };
      state = result.state;
      diagnostics.push(...result.diagnostics);
      await persist();
      return { ok: true };
    },
    async upsertTeam(input: ExpertTeam): Promise<{ ok: boolean; error?: string }> {
      if (input.source !== "custom") return { ok: false, error: "stored teams must be custom" };
      const ids = mergedIds();
      if (input.memberIds.some((id) => !ids.has(id)))
        return { ok: false, error: "unknown team member" };
      const exists = state.teams.some((team) => team.id === input.id);
      state = {
        ...state,
        teams: exists
          ? state.teams.map((team) => (team.id === input.id ? input : team))
          : [...state.teams, input],
      };
      await persist();
      return { ok: true };
    },
    async deleteTeam(id: string): Promise<{ ok: boolean; error?: string }> {
      if (!state.teams.some((team) => team.id === id))
        return { ok: false, error: "team not found" };
      const selections: Record<string, ExpertSelection> = {};
      for (const [taskId, selection] of Object.entries(state.selections)) {
        if (selection.teamId === id) continue;
        selections[taskId] = selection;
      }
      state = {
        ...state,
        teams: state.teams.filter((team) => team.id !== id),
        selections,
        recent: state.recent.filter((entry) => !(entry.kind === "team" && entry.id === id)),
      };
      await persist();
      return { ok: true };
    },
    async recordRecent(entry: ExpertRecentEntry): Promise<void> {
      state = recordRecent(state, entry);
      await persist();
    },
    duplicateBuiltin(builtinId: string, newId: string): Expert | undefined {
      return duplicateBuiltinAsCustom(options.builtins, builtinId, newId);
    },
  };
}
