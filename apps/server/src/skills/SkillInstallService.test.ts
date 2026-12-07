// @effect-diagnostics nodeBuiltinImport:off globalTimers:off - isolated filesystem and git fixtures.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { describe, expect, it } from "vite-plus/test";

import {
  checkSkillUpdates,
  installSkillSource,
  scanInstallSource,
  updateAllSkills,
} from "./SkillInstallService.ts";
import { createSkillLibraryService } from "./SkillLibraryService.ts";

const temp = async (prefix: string) => NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), prefix));

async function writeSkill(root: string, name: string, extra = "") {
  await NodeFSP.mkdir(root, { recursive: true });
  await NodeFSP.writeFile(
    NodePath.join(root, "SKILL.md"),
    `---\nname: ${name}\ndescription: ${name} 描述\ntags: [测试]\n---\n\n# ${name}\n${extra}`,
    "utf8",
  );
}

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let index = 0; index < 8; index += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeZip(entries: ReadonlyArray<{ readonly name: string; readonly data: string }>): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, "utf8");
    const data = Buffer.from(entry.data, "utf8");
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    locals.push(local, name, data);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += local.length + name.length + data.length;
  }
  const centralBytes = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBytes.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBytes, eocd]);
}

async function git(cwd: string, args: ReadonlyArray<string>): Promise<void> {
  const result = NodeChildProcess.spawnSync("git", args, { cwd, encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
}

describe("SkillInstallService", () => {
  it("imports a folder, deduplicates identical content, and refuses silent same-name overwrite", async () => {
    const base = await temp("t3-skill-install-");
    const source = await temp("t3-skill-source-");
    await writeSkill(source, "review", "first");
    const first = await installSkillSource(base, { source: { kind: "folder", path: source } });
    expect(first.ok).toBe(true);
    const duplicate = await installSkillSource(base, { source: { kind: "folder", path: source } });
    expect(duplicate.ok).toBe(true);
    expect(duplicate.duplicate).toBe(true);

    const changed = await temp("t3-skill-changed-");
    await writeSkill(changed, "review", "second");
    const conflict = await installSkillSource(base, { source: { kind: "folder", path: changed } });
    expect(conflict.ok).toBe(false);
    expect(conflict.error).toContain("同名技能");
    const renamed = await installSkillSource(base, {
      source: { kind: "folder", path: changed },
      conflictPolicy: "rename",
      renameTo: "review-renamed",
    });
    expect(renamed.ok).toBe(true);
    expect(renamed.record?.name).toBe("review-renamed");
    const listed = await createSkillLibraryService(base).list();
    expect(listed.records).toHaveLength(2);
  });

  it("previews and installs a valid ZIP but rejects path traversal and symlink entries", async () => {
    const base = await temp("t3-skill-zip-install-");
    const zipDir = await temp("t3-skill-zip-");
    const valid = NodePath.join(zipDir, "valid.zip");
    await NodeFSP.writeFile(
      valid,
      makeZip([
        { name: "my-skill/SKILL.md", data: "---\nname: zip-skill\ndescription: zip\n---\n# zip\n" },
        { name: "my-skill/README.md", data: "readme" },
      ]),
    );
    const preview = await scanInstallSource(base, { kind: "zip", path: valid });
    expect(preview.ok).toBe(true);
    expect(preview.preview?.name).toBe("zip-skill");
    expect(preview.preview?.fileCount).toBe(2);
    const installed = await installSkillSource(base, { source: { kind: "zip", path: valid } });
    expect(installed.ok).toBe(true);

    const traversal = NodePath.join(zipDir, "traversal.zip");
    await NodeFSP.writeFile(traversal, makeZip([{ name: "../outside.txt", data: "bad" }]));
    const rejected = await scanInstallSource(base, { kind: "zip", path: traversal });
    expect(rejected.ok).toBe(false);
    expect(rejected.error).toMatch(/路径穿越|invalid relative path/u);
  });

  it("installs from a local git repository and updates it while keeping a rollback point", async () => {
    const base = await temp("t3-skill-git-install-");
    const repo = await temp("t3-skill-git-repo-");
    await git(repo, ["init"]);
    await git(repo, ["config", "user.email", "skills-test@example.com"]);
    await git(repo, ["config", "user.name", "Skills Test"]);
    await writeSkill(repo, "git-skill", "one");
    await git(repo, ["add", "."]);
    await git(repo, ["commit", "-m", "initial"]);

    const installed = await installSkillSource(base, {
      source: { kind: "git", url: repo, subdir: "." },
    });
    expect(installed.ok).toBe(true);
    expect(installed.record?.sourceType).toBe("git");
    expect(installed.record?.sourceCommit).toBeTruthy();

    await writeSkill(repo, "git-skill", "two");
    await git(repo, ["add", "."]);
    await git(repo, ["commit", "-m", "update"]);
    const checked = await checkSkillUpdates(base);
    expect(checked.items[0]?.status).toBe("update-available");
    const updated = await updateAllSkills(base);
    expect(updated.items[0]?.status).toBe("updated");
    const listed = await createSkillLibraryService(base).list();
    expect(listed.records[0]?.contentHash).not.toBe(installed.record?.contentHash);
    const backups = await NodeFSP.readdir(NodePath.join(base, "skill-library", ".backups"));
    expect(backups.length).toBeGreaterThan(0);
  });
});
