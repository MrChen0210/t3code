import * as NodeOS from "node:os";
// @effect-diagnostics-next-line nodeBuiltinImport:off - isolated absolute test roots.
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import {
  buildSkillDeploymentTargets,
  findSkillDeploymentTarget,
} from "./SkillDeploymentTargetRegistry.ts";

let tempCounter = 0;
const temp = () => NodePath.join(NodeOS.tmpdir(), `t3-deploy-${process.pid}-${tempCounter++}`);

describe("SkillDeploymentTargetRegistry", () => {
  it("lists resolved provider roots with stable unique ids and scopes", () => {
    const root = temp();
    const targets = buildSkillDeploymentTargets([
      {
        provider: "claude",
        supportsProjectScope: true,
        roots: [
          { directory: NodePath.join(root, "home", "skills"), scope: "user", source: "user" },
          {
            directory: NodePath.join(root, "project", ".claude", "skills"),
            scope: "project",
            source: "project",
          },
        ],
      },
      {
        provider: "antigravity",
        roots: [
          { directory: NodePath.join(root, "gemini", "skills"), scope: "user", source: "config" },
        ],
      },
    ]);
    expect(targets.map((target) => target.id)).toEqual([
      "claude.global.user.0",
      "claude.project.project.0",
      "antigravity.global.config.0",
    ]);
    expect(targets.every((target) => target.available)).toBe(true);
    expect(new Set(targets.map((target) => target.id)).size).toBe(targets.length);
    expect(findSkillDeploymentTarget(targets, "claude.project.project.0")?.scope).toBe("project");
    expect(targets.every((target) => target.rootPath.includes(root))).toBe(true);
  });

  it("marks a project target unavailable when cwd is missing", () => {
    const targets = buildSkillDeploymentTargets([
      { provider: "claude", supportsProjectScope: true, roots: [] },
    ]);
    expect(targets.find((target) => target.id === "claude.project.unavailable.0")).toMatchObject({
      scope: "project",
      available: false,
      reason: expect.stringContaining("项目工作目录"),
    });
  });

  it("rejects relative roots and dedupes the same normalized root", () => {
    const root = temp();
    const targets = buildSkillDeploymentTargets([
      {
        provider: "claude",
        roots: [
          { directory: "relative/skills", scope: "user", source: "user" },
          { directory: NodePath.join(root, "skills"), scope: "user", source: "managed" },
          {
            directory: NodePath.join(root, "skills", "..", "skills"),
            scope: "user",
            source: "duplicate",
          },
        ],
      },
    ]);
    const relative = targets.filter(
      (target) => target.rootPath === NodePath.normalize("relative/skills"),
    );
    expect(relative).toHaveLength(1);
    expect(relative[0]?.available).toBe(false);
    expect(relative[0]?.reason).toContain("绝对路径");
    expect(targets.filter((target) => target.available)).toHaveLength(1);
  });

  it("does not create any directory while building targets", async () => {
    const root = temp();
    const targets = buildSkillDeploymentTargets([
      {
        provider: "claude",
        roots: [{ directory: NodePath.join(root, "missing"), scope: "user", source: "user" }],
      },
    ]);
    expect(targets[0]?.available).toBe(true);
    const { access } = await import("node:fs/promises");
    await expect(access(NodePath.join(root, "missing"))).rejects.toThrow();
  });
});
