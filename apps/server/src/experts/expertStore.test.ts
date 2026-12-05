import * as NodeOS from "node:os";
// @effect-diagnostics-next-line nodeBuiltinImport:off - test temp path.
import * as NodePath from "node:path";
// @effect-diagnostics-next-line nodeBuiltinImport:off - test writes isolated files.
import * as NodeFSP from "node:fs/promises";

import type { Expert, ExpertTeam } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  createFileExpertStore,
  deleteCustomExpert,
  duplicateBuiltinAsCustom,
  emptyStoreState,
  mergeExperts,
  recordRecent,
  sanitizeStore,
  setTaskSelection,
  upsertCustomExpert,
} from "./expertStore.ts";

const builtin: Expert = {
  id: "builtin.agent-engineer",
  name: "AI Agent 开发工程师",
  initials: "AE",
  icon: "agent",
  description: "desc",
  category: "工程",
  tags: ["Agent"],
  instructions: "instructions",
  source: "builtin",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  exclusiveScopes: ["implementation"],
};

const custom = (id: string): Expert => ({
  id,
  name: `自定义 ${id}`,
  initials: "C",
  icon: "stack",
  description: "d",
  category: "工程",
  tags: ["t"],
  instructions: "do work",
  source: "custom",
  createdAt: "2026-02-01T00:00:00.000Z",
  updatedAt: "2026-02-01T00:00:00.000Z",
});

describe("sanitizeStore", () => {
  it("falls back to an empty store for a non-object", () => {
    const { state, diagnostics } = sanitizeStore("nope");
    expect(state.experts).toEqual([]);
    expect(diagnostics.length).toBe(1);
  });

  it("drops invalid/builtin rows and preserves unknown top-level keys", () => {
    const { state, diagnostics } = sanitizeStore({
      version: 1,
      futureKey: { keep: true },
      experts: [custom("a"), { id: "bad" }, { ...custom("b"), source: "builtin" }],
      teams: [
        {
          id: "t",
          name: "T",
          description: "",
          memberIds: ["a", "missing", "a"],
          source: "custom",
          createdAt: "x",
          updatedAt: "x",
        },
      ],
      selections: { task1: { expertId: "a" }, task2: { expertId: "ghost" }, task3: {} },
      recent: [{ id: "a", kind: "expert", usedAt: "2026-03-01T00:00:00.000Z" }],
    });
    expect(state.experts.map((expert) => expert.id)).toEqual(["a"]);
    // Dedupe only; built-in/unknown members are resolved after the merge.
    expect(state.teams[0]?.memberIds).toEqual(["a", "missing"]);
    expect(state.selections.task1).toEqual({ expertId: "a" });
    expect(state.selections.task2).toEqual({ expertId: "ghost" });
    expect(state.selections.task3).toBeUndefined();
    expect(state.extra).toEqual({ futureKey: { keep: true } });
    expect(diagnostics.length).toBeGreaterThan(0);
  });
});

describe("merge / edit", () => {
  it("a built-in id wins over a stored duplicate", () => {
    const { experts } = mergeExperts([builtin], [{ ...custom("builtin.agent-engineer") }]);
    expect(experts).toHaveLength(1);
    expect(experts[0]?.source).toBe("builtin");
  });

  it("refuses to edit or delete a built-in", () => {
    const state = emptyStoreState();
    expect(
      upsertCustomExpert(state, { ...builtin, source: "custom" }, new Set([builtin.id])).error,
    ).toBeDefined();
    expect(deleteCustomExpert(state, builtin.id, new Set([builtin.id])).error).toBeDefined();
  });

  it("copies a built-in to a new custom id", () => {
    const copy = duplicateBuiltinAsCustom([builtin], builtin.id, "custom.copy");
    expect(copy?.id).toBe("custom.copy");
    expect(copy?.source).toBe("custom");
  });

  it("deleting a custom expert cleans teams and selections", () => {
    const state = {
      ...emptyStoreState(),
      experts: [custom("a")],
      teams: [
        {
          id: "team-ab",
          name: "T",
          description: "",
          memberIds: ["a"],
          source: "custom",
          createdAt: "x",
          updatedAt: "x",
        } as ExpertTeam,
      ],
      selections: { task1: { expertId: "a" }, task2: { teamId: "team-ab" } },
    };
    const result = deleteCustomExpert(state, "a", new Set([builtin.id]));
    expect(result.state.experts).toEqual([]);
    expect(result.state.teams).toEqual([]);
    expect(result.state.selections).toEqual({});
  });
});

describe("task selection and recent use", () => {
  it("validates that a task selects an existing expert or team, not both", () => {
    const state = emptyStoreState();
    const ids = new Set(["a"]);
    const teams = new Set(["team"]);
    expect(setTaskSelection(state, "t", { expertId: "ghost" }, ids, teams).error).toBeDefined();
    expect(
      setTaskSelection(state, "t", { expertId: "a", teamId: "team" }, ids, teams).error,
    ).toBeDefined();
    expect(setTaskSelection(state, "t", { expertId: "a" }, ids, teams).state.selections.t).toEqual({
      expertId: "a",
    });
    expect(setTaskSelection(state, "t", null, ids, teams).state.selections.t).toBeUndefined();
  });

  it("sorts recent use by time and dedupes by id", () => {
    let state = emptyStoreState();
    state = recordRecent(state, { id: "a", kind: "expert", usedAt: "2026-03-01T00:00:00.000Z" });
    state = recordRecent(state, { id: "b", kind: "expert", usedAt: "2026-03-02T00:00:00.000Z" });
    state = recordRecent(state, { id: "a", kind: "expert", usedAt: "2026-03-03T00:00:00.000Z" });
    expect(state.recent.map((entry) => entry.id)).toEqual(["a", "b"]);
  });
});

describe("file store", () => {
  const tempFile = async () => {
    const dir = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-expert-p3a-"));
    return NodePath.join(dir, "experts.json");
  };

  it("persists custom experts, selections and recent use across restart", async () => {
    const filePath = await tempFile();
    const first = createFileExpertStore({ filePath, builtins: [builtin] });
    await first.load();
    expect(await first.upsertExpert(custom("a"))).toEqual({ ok: true });
    expect(await first.setTaskSelection("task1", { expertId: "a" })).toEqual({ ok: true });
    await first.recordRecent({ id: "a", kind: "expert", usedAt: "2026-03-01T00:00:00.000Z" });

    const second = createFileExpertStore({ filePath, builtins: [builtin] });
    const view = await second.load();
    expect(view.experts.map((expert) => expert.id)).toEqual([builtin.id, "a"]);
    expect(await second.getTaskSelection("task1")).toEqual({ expertId: "a" });
    // Built-in stays code-only: the file holds just the custom expert.
    const saved = JSON.parse(await NodeFSP.readFile(filePath, "utf8"));
    expect(saved.experts.map((expert: { id: string }) => expert.id)).toEqual(["a"]);
  });

  it("recovers to an empty store from a corrupt file and keeps unknown keys across saves", async () => {
    const filePath = await tempFile();
    await NodeFSP.writeFile(filePath, "{ not json", "utf8");
    const store = createFileExpertStore({ filePath, builtins: [builtin] });
    expect((await store.load()).experts.map((expert) => expert.id)).toEqual([builtin.id]);

    await NodeFSP.writeFile(
      filePath,
      JSON.stringify({ version: 1, future: 1, experts: [], teams: [], selections: {}, recent: [] }),
      "utf8",
    );
    const preserving = createFileExpertStore({ filePath, builtins: [builtin] });
    await preserving.load();
    await preserving.upsertExpert(custom("b"));
    const saved = JSON.parse(await NodeFSP.readFile(filePath, "utf8"));
    expect(saved.future).toBe(1);
  });

  it("is idempotent across repeated loads", async () => {
    const filePath = await tempFile();
    const store = createFileExpertStore({ filePath, builtins: [builtin] });
    await store.load();
    await store.upsertExpert(custom("a"));
    const again = createFileExpertStore({ filePath, builtins: [builtin] });
    await again.load();
    await again.load();
    expect((await again.load()).experts.map((expert) => expert.id)).toEqual([builtin.id, "a"]);
  });
});
