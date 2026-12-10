import * as NodeOS from "node:os";
// @effect-diagnostics-next-line nodeBuiltinImport:off - isolated test temp path.
import * as NodePath from "node:path";
// @effect-diagnostics-next-line nodeBuiltinImport:off - isolated test files.
import * as NodeFSP from "node:fs/promises";

import { describe, expect, it } from "vite-plus/test";

import { createSkillLibraryService } from "./SkillLibraryService.ts";

const temp = async () => NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-skill-library-"));

async function writeSkill(root: string, name: string, options: { readonly skill?: string } = {}) {
  await NodeFSP.mkdir(root, { recursive: true });
  await NodeFSP.writeFile(
    NodePath.join(root, "SKILL.md"),
    options.skill ??
      `---\nname: ${name}\ndescription: ${name} 的简介\ntags: [测试, 技能]\n---\n\n# ${name}\n`,
    "utf8",
  );
}

describe("SkillLibraryService", () => {
  it("imports a valid skill atomically and lists the persisted record", async () => {
    const base = await temp();
    const source = await temp();
    await writeSkill(source, "代码审查");
    await NodeFSP.writeFile(NodePath.join(source, "run.sh"), "#!/bin/sh\necho hi\n", "utf8");
    const service = createSkillLibraryService(base);
    const result = await service.importFolder(source);
    expect(result.ok).toBe(true);
    expect(result.record?.name).toBe("代码审查");
    expect(result.record?.scriptCount).toBe(1);
    expect(result.duplicate).toBe(false);
    const listed = await createSkillLibraryService(base).list();
    expect(listed.records).toHaveLength(1);
    expect(listed.records[0]?.contentHash).toBe(result.record?.contentHash);
  });

  it("deduplicates identical content and rejects a same-name different-content import", async () => {
    const base = await temp();
    const source = await temp();
    await writeSkill(source, "同名技能");
    const service = createSkillLibraryService(base);
    const first = await service.importFolder(source);
    expect(first.ok).toBe(true);
    expect((await service.importFolder(source)).duplicate).toBe(true);

    const changed = await temp();
    await writeSkill(changed, "同名技能", {
      skill: "---\nname: 同名技能\ndescription: 不同内容\n---\n\nchanged\n",
    });
    const conflict = await service.importFolder(changed);
    expect(conflict.ok).toBe(false);
    expect(conflict.error).toContain("同名技能");
    expect((await service.list()).records).toHaveLength(1);
  });

  it("imports the SKILL.md file path itself and reports duplicate content", async () => {
    const base = await temp();
    const source = await temp();
    await writeSkill(source, "直接文件导入");
    const service = createSkillLibraryService(base);
    const first = await service.importFolder(NodePath.join(source, "SKILL.md"));
    expect(first.ok).toBe(true);
    expect(first.record?.name).toBe("直接文件导入");
    const again = await service.importFolder(NodePath.join(source, "SKILL.md"));
    expect(again.ok).toBe(true);
    expect(again.duplicate).toBe(true);
    expect(again.record?.id).toBe(first.record?.id);
  });

  it("rejects missing SKILL.md and malformed frontmatter without leaving a record", async () => {
    const base = await temp();
    const source = await temp();
    await NodeFSP.writeFile(NodePath.join(source, "README.md"), "no skill", "utf8");
    const service = createSkillLibraryService(base);
    const missing = await service.importFolder(source);
    expect(missing.ok).toBe(false);
    expect(missing.error).toContain("SKILL.md");
    expect(missing.error).toContain(source);
    expect((await service.list()).records).toHaveLength(0);

    const bad = await temp();
    await writeSkill(bad, "坏技能", { skill: "---\nname: 坏技能\n" });
    const malformed = await service.importFolder(bad);
    expect(malformed.ok).toBe(false);
    expect(malformed.error).toContain("frontmatter");
    expect(malformed.error).toContain(NodePath.join(bad, "SKILL.md"));
    expect((await service.list()).records).toHaveLength(0);
  });

  it("falls back to an empty library when the record file is corrupt", async () => {
    const base = await temp();
    await NodeFSP.writeFile(NodePath.join(base, "skill-library.json"), "{ broken", "utf8");
    const listed = await createSkillLibraryService(base).list();
    expect(listed.records).toEqual([]);
    expect(listed.diagnostics.length).toBeGreaterThan(0);
  });
});

describe("SkillLibraryService detail and delete", () => {
  it("returns a size-capped SKILL.md preview and deletes the managed copy and record", async () => {
    const base = await temp();
    const source = await temp();
    await writeSkill(source, "审查");
    const imported = await createSkillLibraryService(base).importFolder(source);
    expect(imported.ok).toBe(true);
    const detail = await createSkillLibraryService(base).detail(imported.record!.id);
    expect(detail.ok).toBe(true);
    expect(detail.detail?.preview).toContain("审查");
    expect(await createSkillLibraryService(base).delete(imported.record!.id)).toEqual({ ok: true });
    expect((await createSkillLibraryService(base).list()).records).toHaveLength(0);
    expect((await createSkillLibraryService(base).delete(imported.record!.id)).ok).toBe(false);
  });

  it("blocks deletion while a deployment record points at the record", async () => {
    const base = await temp();
    const source = await temp();
    await writeSkill(source, "审查");
    const imported = await createSkillLibraryService(base).importFolder(source);
    await NodeFSP.writeFile(
      NodePath.join(base, "skill-deployments.json"),
      JSON.stringify({ records: [{ libraryRecordId: imported.record!.id }] }),
      "utf8",
    );
    const result = await createSkillLibraryService(base).delete(imported.record!.id);
    expect(result.ok).toBe(false);
    expect(result.error).toContain("部署");
    expect((await createSkillLibraryService(base).list()).records).toHaveLength(1);
  });

  it("rejects a record whose managed path escapes the library root", async () => {
    const base = await temp();
    const record = {
      id: "custom.bad",
      name: "bad",
      description: "bad",
      tags: [],
      sourceType: "local-folder",
      sourcePath: base,
      importedAt: "2026-01-01T00:00:00.000Z",
      contentHash: "x",
      skillMdPath: "SKILL.md",
      libraryPath: "../outside",
      fileCount: 1,
      totalBytes: 1,
      scriptCount: 0,
      binaryCount: 0,
      conflictStatus: "none",
    };
    await NodeFSP.writeFile(
      NodePath.join(base, "skill-library.json"),
      JSON.stringify({ records: [record] }),
      "utf8",
    );
    const detail = await createSkillLibraryService(base).detail("custom.bad");
    expect(detail.ok).toBe(false);
    expect(detail.error).toContain("越界");
  });
});

describe("SkillLibraryService createFromText", () => {
  it("creates a real managed skill from text and rejects a duplicate name", async () => {
    const base = await temp();
    const service = createSkillLibraryService(base);
    const created = await service.createFromText({
      name: "weekly-report",
      description: "整理一周工作记录并生成周报草稿",
      instructions: "读取本周工作记录，按项目分组，输出中文周报。",
      tags: ["效率", "文档"],
    });
    expect(created.ok).toBe(true);
    expect(created.record?.name).toBe("weekly-report");
    expect(created.record?.sourceType).toBe("created");
    expect(created.record?.tags).toEqual(["效率", "文档"]);
    const listed = await service.list();
    expect(listed.records).toHaveLength(1);
    expect(listed.records[0]?.libraryPath).toBe(created.record?.libraryPath);

    const duplicate = await service.createFromText({
      name: "weekly-report",
      description: "另一个简介",
      instructions: "另一段指令",
      tags: [],
    });
    expect(duplicate.ok).toBe(false);
    expect(duplicate.error).toContain("同名技能");
    expect((await service.list()).records).toHaveLength(1);
  });
});
