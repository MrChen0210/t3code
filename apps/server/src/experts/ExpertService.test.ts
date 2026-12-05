import * as NodeOS from "node:os";
// @effect-diagnostics-next-line nodeBuiltinImport:off - test temp path.
import * as NodePath from "node:path";
// @effect-diagnostics-next-line nodeBuiltinImport:off - test writes isolated files.
import * as NodeFSP from "node:fs/promises";

import { describe, expect, it } from "vite-plus/test";

import { builtinExperts, createExpertService, expertStoreFilePath } from "./ExpertService.ts";

const tempBaseDir = async () => NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-expert-p3b1-"));

describe("builtinExperts", () => {
  it("adapts the six built-in experts to the persisted contract shape", () => {
    const experts = builtinExperts();
    expect(experts).toHaveLength(6);
    expect(experts.every((expert) => expert.source === "builtin")).toBe(true);
    expect(experts[0]?.id).toBe("builtin.agent-engineer");
  });
});

describe("createExpertService", () => {
  it("places the store under baseDir/experts.json", async () => {
    const dir = await tempBaseDir();
    expect(expertStoreFilePath(dir)).toBe(NodePath.join(dir, "experts.json"));
  });

  it("lists merged experts and keeps selections + recent use across a restart", async () => {
    const dir = await tempBaseDir();
    const service = createExpertService(dir);
    const catalog = await service.catalog();
    expect(catalog.experts.map((expert) => expert.id)).toContain("builtin.agent-engineer");

    expect(await service.getTaskSelection("task-1")).toBeNull();
    expect(await service.setTaskSelection("task-1", { expertId: "builtin.code-review" })).toEqual({
      ok: true,
    });

    const restarted = createExpertService(dir);
    expect(await restarted.getTaskSelection("task-1")).toEqual({ expertId: "builtin.code-review" });
    const recent = (await restarted.catalog()).recent;
    expect(recent[0]).toMatchObject({ id: "builtin.code-review", kind: "expert" });

    expect(await restarted.clearTaskSelection("task-1")).toEqual({ ok: true });
    expect(await restarted.getTaskSelection("task-1")).toBeNull();
  });

  it("rejects a dangling expert selection", async () => {
    const dir = await tempBaseDir();
    const service = createExpertService(dir);
    const result = await service.setTaskSelection("task-2", { expertId: "ghost" });
    expect(result.ok).toBe(false);
  });

  it("falls back to built-ins only when the file is corrupt", async () => {
    const dir = await tempBaseDir();
    await NodeFSP.writeFile(expertStoreFilePath(dir), "{ broken", "utf8");
    const catalog = await createExpertService(dir).catalog();
    expect(catalog.experts).toHaveLength(6);
    expect(catalog.teams).toEqual([]);
  });
});

describe("createExpertService custom expert and team CRUD", () => {
  const customExpert = (overrides: Partial<import("@t3tools/contracts").Expert> = {}) => ({
    id: "custom.expert.reviewer",
    name: "自定义审查专家",
    initials: "CR",
    icon: "review" as const,
    description: "我的审查专家",
    category: "质量",
    tags: ["审查"],
    instructions: "你是审查专家。",
    source: "custom" as const,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  });

  it("validates empty names and instructions", async () => {
    const service = createExpertService(await tempBaseDir());
    expect((await service.upsertExpert(customExpert({ name: " " }))).error).toContain("名称");
    expect((await service.upsertExpert(customExpert({ instructions: " " }))).error).toContain(
      "角色指令",
    );
  });

  it("creates, updates, deletes and clears dangling selections/recent", async () => {
    const dir = await tempBaseDir();
    const service = createExpertService(dir);
    expect(await service.upsertExpert(customExpert())).toEqual({ ok: true });
    expect((await service.catalog()).experts.map((expert) => expert.id)).toContain(
      "custom.expert.reviewer",
    );
    expect(
      await service.upsertExpert(
        customExpert({ name: "改名审查专家", updatedAt: "2026-01-02T00:00:00.000Z" }),
      ),
    ).toEqual({ ok: true });
    expect(
      (await createExpertService(dir).catalog()).experts.find(
        (expert) => expert.id === "custom.expert.reviewer",
      )?.name,
    ).toBe("改名审查专家");
    expect(
      await service.setTaskSelection("task-custom", { expertId: "custom.expert.reviewer" }),
    ).toEqual({ ok: true });
    expect(await service.deleteExpert("custom.expert.reviewer")).toEqual({ ok: true });
    expect(await service.getTaskSelection("task-custom")).toBeNull();
    expect(
      (await service.catalog()).recent.some((entry) => entry.id === "custom.expert.reviewer"),
    ).toBe(false);
  });

  it("rejects editing/deleting a built-in expert", async () => {
    const service = createExpertService(await tempBaseDir());
    expect((await service.upsertExpert(customExpert({ id: "builtin.agent-engineer" }))).ok).toBe(
      false,
    );
    expect((await service.deleteExpert("builtin.agent-engineer")).ok).toBe(false);
  });

  it("creates teams, keeps member order, and removes dangling members with the expert", async () => {
    const service = createExpertService(await tempBaseDir());
    expect(await service.upsertExpert(customExpert())).toEqual({ ok: true });
    const team = {
      id: "custom.team.review",
      name: "审查小组",
      description: "团队",
      memberIds: ["custom.expert.reviewer", "builtin.code-review"],
      source: "custom" as const,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    expect(await service.upsertTeam(team)).toEqual({ ok: true });
    expect(await service.setTaskSelection("task-team", { teamId: team.id })).toEqual({ ok: true });
    expect(
      (await service.catalog()).teams.find((candidate) => candidate.id === team.id)?.memberIds,
    ).toEqual(team.memberIds);
    expect(await service.deleteExpert("custom.expert.reviewer")).toEqual({ ok: true });
    expect(
      (await service.catalog()).teams.find((candidate) => candidate.id === team.id)?.memberIds,
    ).toEqual(["builtin.code-review"]);
    expect(await service.deleteTeam(team.id)).toEqual({ ok: true });
  });
});
