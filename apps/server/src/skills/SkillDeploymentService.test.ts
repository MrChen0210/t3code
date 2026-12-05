import * as NodeOS from "node:os";
// @effect-diagnostics-next-line nodeBuiltinImport:off - isolated test temp paths.
import * as NodePath from "node:path";
// @effect-diagnostics-next-line nodeBuiltinImport:off - isolated test files.
import * as NodeFSP from "node:fs/promises";

import { describe, expect, it } from "vite-plus/test";

import { createSkillLibraryService } from "./SkillLibraryService.ts";
import { createSkillDeploymentService } from "./SkillDeploymentService.ts";

const temp = async () => NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-deploy-"));

async function importSkill(base: string, source: string, name: string) {
  await NodeFSP.mkdir(source, { recursive: true });
  await NodeFSP.writeFile(
    NodePath.join(source, "SKILL.md"),
    `---\nname: ${name}\ndescription: ${name}\n---\n\n# ${name}\n`,
    "utf8",
  );
  return createSkillLibraryService(base).importFolder(source);
}

const targetFor = (root: string) =>
  ({
    id: "claude.global.user.0",
    provider: "claude",
    scope: "global" as const,
    rootPath: root,
    available: true,
    reason: "",
  }) as const;

describe("SkillDeploymentService", () => {
  it("deploys a central record, persists the record, and is idempotent", async () => {
    const base = await temp();
    const source = await temp();
    const targetRoot = await temp();
    const imported = await importSkill(base, source, "review");
    expect(imported.ok).toBe(true);
    const service = createSkillDeploymentService(base, [targetFor(targetRoot)]);
    const first = await service.deploy(imported.record!.id, "claude.global.user.0");
    expect(first.ok).toBe(true);
    expect(first.record?.skillName).toBe("review");
    expect(first.record?.method === "junction" || first.record?.method === "copy").toBe(true);
    expect(await NodeFSP.lstat(NodePath.join(targetRoot, "review"))).toBeDefined();
    const second = await service.deploy(imported.record!.id, "claude.global.user.0");
    expect(second.ok).toBe(true);
    expect(second.record?.id).toBe(first.record?.id);
    expect(await createSkillDeploymentService(base, [targetFor(targetRoot)]).list()).toHaveLength(
      1,
    );
  });

  it("refuses to overwrite a pre-existing target with no deployment record", async () => {
    const base = await temp();
    const source = await temp();
    const targetRoot = await temp();
    const imported = await importSkill(base, source, "review");
    await NodeFSP.mkdir(NodePath.join(targetRoot, "review"), { recursive: true });
    const service = createSkillDeploymentService(base, [targetFor(targetRoot)]);
    expect(await service.deploy(imported.record!.id, "claude.global.user.0")).toMatchObject({
      ok: false,
      error: expect.stringContaining("已拒绝覆盖"),
    });
    expect(await service.list()).toHaveLength(0);
  });

  it("rolls back a newly created target when the record write fails", async () => {
    const base = await temp();
    const source = await temp();
    const targetRoot = await temp();
    const imported = await importSkill(base, source, "review");
    const service = createSkillDeploymentService(base, [targetFor(targetRoot)], {
      onBeforeRecordWrite: async () => {
        throw new Error("injected record failure");
      },
    });
    const result = await service.deploy(imported.record!.id, "claude.global.user.0");
    expect(result.ok).toBe(false);
    expect(result.error).toContain("部署失败");
    await expect(NodeFSP.lstat(NodePath.join(targetRoot, "review"))).rejects.toThrow();
    expect(await service.list()).toHaveLength(0);
  });

  it("rejects unavailable and relative targets and unsafe skill directory names", async () => {
    const base = await temp();
    const source = await temp();
    const imported = await importSkill(base, source, "review");
    const unavailable = createSkillDeploymentService(base, [
      {
        id: "bad",
        provider: "claude",
        scope: "global",
        rootPath: "",
        available: false,
        reason: "不可用",
      },
    ]);
    expect(await unavailable.deploy(imported.record!.id, "bad")).toMatchObject({
      ok: false,
      error: "不可用",
    });
    const relative = createSkillDeploymentService(base, [
      {
        id: "rel",
        provider: "claude",
        scope: "global",
        rootPath: "relative",
        available: true,
        reason: "",
      },
    ]);
    expect(await relative.deploy(imported.record!.id, "rel")).toMatchObject({
      ok: false,
      error: expect.stringContaining("绝对路径"),
    });

    const unsafeSource = await temp();
    const unsafe = await importSkill(base, unsafeSource, "a/b");
    expect(unsafe.ok).toBe(true);
    const targetRoot = await temp();
    const service = createSkillDeploymentService(base, [targetFor(targetRoot)]);
    expect(await service.deploy(unsafe.record!.id, "claude.global.user.0")).toMatchObject({
      ok: false,
      error: expect.stringContaining("目录名"),
    });
  });

  it("fails when the central hash drifts and when an existing deployment target disappears", async () => {
    const base = await temp();
    const source = await temp();
    const targetRoot = await temp();
    const imported = await importSkill(base, source, "review");
    const libraryRecord = imported.record!;
    await NodeFSP.writeFile(
      NodePath.join(base, libraryRecord.libraryPath, "SKILL.md"),
      "---\nname: review\ndescription: changed\n---\n",
      "utf8",
    );
    const driftService = createSkillDeploymentService(base, [targetFor(targetRoot)]);
    expect(await driftService.deploy(libraryRecord.id, "claude.global.user.0")).toMatchObject({
      ok: false,
      error: expect.stringContaining("哈希"),
    });

    const base2 = await temp();
    const source2 = await temp();
    const imported2 = await importSkill(base2, source2, "review");
    const service = createSkillDeploymentService(base2, [targetFor(targetRoot)]);
    expect((await service.deploy(imported2.record!.id, "claude.global.user.0")).ok).toBe(true);
    await NodeFSP.rm(NodePath.join(targetRoot, "review"), { recursive: true, force: true });
    expect(await service.deploy(imported2.record!.id, "claude.global.user.0")).toMatchObject({
      ok: false,
      error: expect.stringContaining("不一致"),
    });
  });

  it("serializes concurrent deployments into one record", async () => {
    const base = await temp();
    const source = await temp();
    const targetRoot = await temp();
    const imported = await importSkill(base, source, "review");
    const service = createSkillDeploymentService(base, [targetFor(targetRoot)]);
    const results = await Promise.all([
      service.deploy(imported.record!.id, "claude.global.user.0"),
      service.deploy(imported.record!.id, "claude.global.user.0"),
    ]);
    expect(results.every((result) => result.ok)).toBe(true);
    expect(await service.list()).toHaveLength(1);
  });
});

it("falls back to a copy when junction creation fails", async () => {
  const base = await temp();
  const source = await temp();
  const targetRoot = await temp();
  const imported = await importSkill(base, source, "review");
  const service = createSkillDeploymentService(base, [targetFor(targetRoot)], {
    onBeforeJunction: async () => {
      throw new Error("junction unavailable");
    },
  });
  const result = await service.deploy(imported.record!.id, "claude.global.user.0");
  expect(result.ok).toBe(true);
  expect(result.record?.method).toBe("copy");
  const stat = await NodeFSP.lstat(NodePath.join(targetRoot, "review"));
  expect(stat.isSymbolicLink()).toBe(false);
});

it("treats missing or corrupt deployment records as empty without crashing", async () => {
  const base = await temp();
  const targetRoot = await temp();
  const service = createSkillDeploymentService(base, [targetFor(targetRoot)]);
  expect(await service.list()).toEqual([]);
  await NodeFSP.writeFile(NodePath.join(base, "skill-deployments.json"), "{ broken", "utf8");
  expect(await service.list()).toEqual([]);
});

describe("SkillDeploymentService undeploy", () => {
  it("removes a junction/copy target and record but keeps the central library", async () => {
    const base = await temp();
    const source = await temp();
    const targetRoot = await temp();
    const imported = await importSkill(base, source, "review");
    const service = createSkillDeploymentService(base, [targetFor(targetRoot)]);
    const deployed = await service.deploy(imported.record!.id, "claude.global.user.0");
    expect(deployed.ok).toBe(true);
    const result = await service.undeploy(deployed.record!.id);
    expect(result).toEqual({ ok: true });
    await expect(NodeFSP.lstat(NodePath.join(targetRoot, "review"))).rejects.toThrow();
    expect(await service.list()).toHaveLength(0);
    expect((await createSkillLibraryService(base).list()).records).toHaveLength(1);
    expect((await service.undeploy(deployed.record!.id)).ok).toBe(false);
    expect((await service.deploy(imported.record!.id, "claude.global.user.0")).ok).toBe(true);
    const second = await service.deploy(imported.record!.id, "claude.global.user.0");
    await service.undeploy(second.record!.id);
    expect((await createSkillLibraryService(base).delete(imported.record!.id)).ok).toBe(true);
  });

  it("refuses to remove a copy whose hash drifted", async () => {
    const base = await temp();
    const source = await temp();
    const targetRoot = await temp();
    const imported = await importSkill(base, source, "review");
    const service = createSkillDeploymentService(base, [targetFor(targetRoot)], {
      onBeforeJunction: async () => {
        throw new Error("force copy");
      },
    });
    const deployed = await service.deploy(imported.record!.id, "claude.global.user.0");
    expect(deployed.record?.method).toBe("copy");
    await NodeFSP.writeFile(
      NodePath.join(targetRoot, "review", "extra.txt"),
      "user change",
      "utf8",
    );
    const result = await service.undeploy(deployed.record!.id);
    expect(result.ok).toBe(false);
    expect(result.error).toContain("哈希");
    expect(await service.list()).toHaveLength(1);
  });

  it("rolls back the target when removing the deployment record fails", async () => {
    const base = await temp();
    const source = await temp();
    const targetRoot = await temp();
    const imported = await importSkill(base, source, "review");
    const service = createSkillDeploymentService(base, [targetFor(targetRoot)], {
      onBeforeUndeployRecordWrite: async () => {
        throw new Error("record failure");
      },
    });
    const deployed = await service.deploy(imported.record!.id, "claude.global.user.0");
    const result = await service.undeploy(deployed.record!.id);
    expect(result.ok).toBe(false);
    expect(result.error).toContain("取消部署失败");
    expect(await service.list()).toHaveLength(1);
  });
});
