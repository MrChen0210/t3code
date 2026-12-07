// @effect-diagnostics nodeBuiltinImport:off - isolated temporary skill roots are real files.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";

import { afterEach, describe, expect, it } from "vite-plus/test";

import type { SkillDeploymentTarget } from "@t3tools/contracts";

import { createSkillDeploymentService } from "./SkillDeploymentService.ts";
import { createSkillLibraryService } from "./SkillLibraryService.ts";
import { importExistingSkills, scanExistingSkills } from "./SkillExistingService.ts";

const roots: string[] = [];

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => NodeFSP.rm(root, { recursive: true, force: true })),
  );
});

async function tempRoot(): Promise<string> {
  const root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-skill-existing-"));
  roots.push(root);
  return root;
}

async function writeSkill(root: string, folder: string, name: string, body: string) {
  const directory = NodePath.join(root, folder);
  await NodeFSP.mkdir(directory, { recursive: true });
  await NodeFSP.writeFile(
    NodePath.join(directory, "SKILL.md"),
    `---\nname: ${name}\ndescription: ${name} description\ntags: [test]\n---\n${body}\n`,
    "utf8",
  );
  await NodeFSP.writeFile(NodePath.join(directory, "notes.txt"), body, "utf8");
  return directory;
}

const target = (
  id: string,
  provider: string,
  displayName: string,
  rootPath: string,
): SkillDeploymentTarget => ({
  id,
  provider,
  displayName,
  driverKind: "codex",
  scope: "global",
  rootPath,
  available: true,
  reason: "",
});

describe("existing skill discovery and import", () => {
  it("previews real roots, dedupes same content, preserves sources and keeps conflicts explicit", async () => {
    const baseDir = await tempRoot();
    const codeartsRoot = await tempRoot();
    const codexRoot = await tempRoot();
    const nativeRoot = await tempRoot();
    const alpha = await writeSkill(codeartsRoot, "alpha", "alpha", "Same alpha body.");
    const alphaDuplicate = await writeSkill(codexRoot, "alpha-copy", "alpha", "Same alpha body.");
    await writeSkill(nativeRoot, "alpha", "alpha", "Different alpha body.");
    const targets = [
      target(
        "magpie-codearts.global.codex-home.0",
        "magpie-codearts",
        "CodeArts（Magpie）",
        codeartsRoot,
      ),
      target("magpie-codex.global.codex-home.0", "magpie-codex", "Codex（Magpie）", codexRoot),
      target("codex.global.codex-home.0", "codex", "ChatGPT/Codex（原生）", nativeRoot),
    ];

    const scan = await scanExistingSkills({ baseDir, targets, providers: [] });
    expect(scan.ok).toBe(true);
    expect(scan.summary).toMatchObject({
      sources: 3,
      candidates: 2,
      new: 0,
      nameConflict: 2,
      duplicate: 0,
    });
    const alphaCandidate = scan.candidates.find(
      (candidate) =>
        candidate.contentHash ===
        scan.candidates.find((entry) => entry.sources.length === 2)?.contentHash,
    );
    expect(alphaCandidate?.sources.map((source) => source.provider).sort()).toEqual([
      "magpie-codearts",
      "magpie-codex",
    ]);
    const conflict = scan.candidates.find((candidate) => candidate.status === "name-conflict");
    expect(conflict?.name).toBe("alpha");

    const imported = await importExistingSkills({
      baseDir,
      targets,
      providers: [],
      selections: [
        { key: alphaCandidate!.key, policy: "replace" },
        { key: conflict!.key, policy: "keep" },
      ],
    });
    expect(imported.ok).toBe(true);
    expect(imported).toMatchObject({ imported: 1, assigned: 2, skipped: 1, failed: 0 });

    const library = await createSkillLibraryService(baseDir).list();
    expect(library.records).toHaveLength(1);
    expect(library.records[0]).toMatchObject({
      name: "alpha",
      sourceType: "agent-scan",
      sourceAgent: "magpie-codearts",
      sourceAgentLabel: "CodeArts（Magpie）",
    });
    expect(library.records[0]?.sourceAgents).toHaveLength(2);
    expect(await NodeFSP.stat(alpha)).toBeDefined();
    expect(await NodeFSP.stat(alphaDuplicate)).toBeDefined();

    const deployments = await createSkillDeploymentService(baseDir, targets).list();
    expect(deployments).toHaveLength(2);
    expect(deployments.every((deployment) => deployment.method === "adopted")).toBe(true);
    expect(deployments.every((deployment) => deployment.status === "synced")).toBe(true);
    expect(deployments.map((deployment) => deployment.provider).sort()).toEqual([
      "magpie-codearts",
      "magpie-codex",
    ]);

    // Removing an Agent assignment must never delete the user's original folder.
    const service = createSkillDeploymentService(baseDir, targets);
    const firstDeployment = deployments.find(
      (deployment) => deployment.provider === "magpie-codearts",
    )!;
    expect(await service.undeploy(firstDeployment.id)).toMatchObject({ ok: true });
    expect((await NodeFSP.stat(alpha)).isDirectory()).toBe(true);
    expect(await service.list()).toHaveLength(1);

    // Re-assigning the same imported record adopts the still-existing source instead of copying.
    const redeployed = await service.deploy(library.records[0]!.id, firstDeployment.targetId);
    expect(redeployed.ok).toBe(true);
    expect(redeployed.record?.method).toBe("adopted");
  });

  it("imports a conflicting name under an explicit rename without touching the original", async () => {
    const baseDir = await tempRoot();
    const root = await tempRoot();
    await writeSkill(root, "existing", "alpha", "Existing body.");
    const targets = [
      target("magpie-codearts.global.codex-home.0", "magpie-codearts", "CodeArts（Magpie）", root),
    ];
    const first = await importExistingSkills({
      baseDir,
      targets,
      providers: [],
      selections: [
        { key: (await scanExistingSkills({ baseDir, targets, providers: [] })).candidates[0]!.key },
      ],
    });
    expect(first.ok).toBe(true);

    const secondRoot = await tempRoot();
    const conflictPath = await writeSkill(secondRoot, "alpha", "alpha", "New body.");
    const conflictTarget = target(
      "magpie-codex.global.codex-home.0",
      "magpie-codex",
      "Codex（Magpie）",
      secondRoot,
    );
    const scan = await scanExistingSkills({ baseDir, targets: [conflictTarget], providers: [] });
    expect(scan.candidates[0]?.status).toBe("name-conflict");
    const imported = await importExistingSkills({
      baseDir,
      targets: [conflictTarget],
      providers: [],
      selections: [{ key: scan.candidates[0]!.key, policy: "rename" }],
    });
    expect(imported.ok).toBe(true);
    expect(imported.items[0]?.status).toBe("imported");
    const library = await createSkillLibraryService(baseDir).list();
    expect(library.records.map((record) => record.name).sort()).toEqual(
      expect.arrayContaining(["alpha"]),
    );
    const renamed = library.records.find((record) => record.name.startsWith("alpha-"));
    expect(renamed).toBeDefined();
    expect(renamed?.sourceAgents?.[0]?.path).toBe(conflictPath);
    expect((await NodeFSP.stat(conflictPath)).isDirectory()).toBe(true);
    // A renamed central record cannot represent the old-named source folder, so it must not be
    // registered as an assignment. Only the first, unrenamed import remains deployed.
    expect(await createSkillDeploymentService(baseDir, targets).list()).toHaveLength(1);
  });

  it("merges a later duplicate's source provenance and preserves both Agent assignments", async () => {
    const baseDir = await tempRoot();
    const firstRoot = await tempRoot();
    const secondRoot = await tempRoot();
    const firstPath = await writeSkill(firstRoot, "gamma", "gamma", "Shared gamma body.");
    const secondPath = await writeSkill(secondRoot, "gamma-copy", "gamma", "Shared gamma body.");
    const firstTarget = target(
      "magpie-codearts.global.codex-home.0",
      "magpie-codearts",
      "CodeArts（Magpie）",
      firstRoot,
    );
    const secondTarget = target(
      "magpie-doubao.global.codex-home.0",
      "magpie-doubao",
      "豆包工作（Magpie）",
      secondRoot,
    );
    const firstScan = await scanExistingSkills({
      baseDir,
      targets: [firstTarget],
      providers: [],
    });
    const firstImport = await importExistingSkills({
      baseDir,
      targets: [firstTarget],
      providers: [],
      selections: [{ key: firstScan.candidates[0]!.key }],
    });
    expect(firstImport).toMatchObject({ ok: true, imported: 1, assigned: 1 });

    const duplicateScan = await scanExistingSkills({
      baseDir,
      targets: [secondTarget],
      providers: [],
    });
    expect(duplicateScan.candidates[0]?.status).toBe("duplicate");
    const duplicateImport = await importExistingSkills({
      baseDir,
      targets: [secondTarget],
      providers: [],
      selections: [{ key: duplicateScan.candidates[0]!.key }],
    });
    expect(duplicateImport).toMatchObject({ ok: true, duplicates: 1, assigned: 1, failed: 0 });

    const library = await createSkillLibraryService(baseDir).list();
    expect(library.records).toHaveLength(1);
    expect(library.records[0]?.sourceAgent).toBe("magpie-codearts");
    expect(library.records[0]?.sourceAgents?.map((source) => source.path).sort()).toEqual(
      [firstPath, secondPath].sort(),
    );
    const deployments = await createSkillDeploymentService(baseDir, [
      firstTarget,
      secondTarget,
    ]).list();
    expect(deployments.map((deployment) => deployment.provider).sort()).toEqual([
      "magpie-codearts",
      "magpie-doubao",
    ]);
  });

  it("treats a junctioned adopted skill as synced without deleting its link", async () => {
    const baseDir = await tempRoot();
    const storeRoot = await tempRoot();
    const agentRoot = await tempRoot();
    const realPath = await writeSkill(storeRoot, "junction-source", "junction-source", "Linked.");
    const linkPath = NodePath.join(agentRoot, "junction-source");
    await NodeFSP.symlink(
      realPath,
      linkPath,
      // oxlint-disable-next-line t3code/no-global-process-runtime -- Windows junction test seam.
      process.platform === "win32" ? "junction" : "dir",
    );
    const agentTarget = target(
      "codex.global.codex-home.0",
      "codex",
      "ChatGPT/Codex（原生）",
      agentRoot,
    );
    const scan = await scanExistingSkills({ baseDir, targets: [agentTarget], providers: [] });
    expect(scan.candidates[0]?.sources[0]?.path).toBe(linkPath);
    const imported = await importExistingSkills({
      baseDir,
      targets: [agentTarget],
      providers: [],
      selections: [{ key: scan.candidates[0]!.key }],
    });
    expect(imported).toMatchObject({ ok: true, imported: 1, assigned: 1, failed: 0 });
    const deployments = await createSkillDeploymentService(baseDir, [agentTarget]).list();
    expect(deployments[0]).toMatchObject({ method: "adopted", status: "synced" });
    expect((await NodeFSP.lstat(linkPath)).isSymbolicLink()).toBe(true);
    expect((await NodeFSP.stat(realPath)).isDirectory()).toBe(true);
  });
});
