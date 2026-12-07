import { describe, expect, it } from "vite-plus/test";

import {
  buildSkillsManagerAgents,
  buildSkillsManagerCards,
  cardsForScope,
  chooseAgentTarget,
  isSkillGloballyEnabled,
  skillStatusLabel,
  withGlobalSkillEnabled,
} from "./skillsManagerLogic";

const target = (provider: string, scope: "global" | "project", id: string) => ({
  id,
  provider,
  scope,
  rootPath: "",
  available: true,
  reason: "",
});

const record = (id: string, name: string) => ({
  id,
  name,
  description: `${name} desc`,
  tags: ["test"],
  sourceType: "local-folder" as const,
  sourcePath: `/src/${name}`,
  importedAt: "2026-01-01T00:00:00.000Z",
  contentHash: `hash-${id}`,
  skillMdPath: "SKILL.md",
  libraryPath: `skill-library/${id}`,
  fileCount: 3,
  totalBytes: 100,
  scriptCount: 0,
  binaryCount: 0,
  conflictStatus: "none" as const,
});

describe("skillsManagerLogic", () => {
  it("only presents real deployment providers and chooses project targets first", () => {
    const agents = buildSkillsManagerAgents(
      [
        target("claude", "global", "claude.global.user.0"),
        target("claude", "project", "claude.project.project.0"),
        target("antigravity", "global", "antigravity.global.config.0"),
        target("codex", "global", "codex.global.user.0"),
      ],
      [],
    );
    expect(agents.map((agent) => agent.name)).toEqual(["Antigravity", "Claude"]);
    const claude = agents.find((agent) => agent.provider === "claude")!;
    expect(chooseAgentTarget(claude, "project-1")?.scope).toBe("project");
    expect(chooseAgentTarget(claude, null)?.scope).toBe("global");
  });

  it("counts assigned skills per agent and scopes cards to assignments", () => {
    const agents = buildSkillsManagerAgents(
      [
        target("claude", "global", "claude.global.user.0"),
        target("antigravity", "global", "antigravity.global.config.0"),
      ],
      [
        {
          id: "deploy.1",
          libraryRecordId: "skill.1",
          skillName: "one",
          contentHash: "hash-1",
          targetId: "claude.global.user.0",
          provider: "claude",
          scope: "global",
          targetRoot: "/root",
          targetPath: "/root/one",
          managedPath: "skill-library/skill.1",
          method: "junction",
          deployedAt: "2026-01-01T00:00:00.000Z",
          status: "synced",
        },
      ],
    );
    const claude = agents.find((agent) => agent.provider === "claude")!;
    expect(claude.assignedCount).toBe(1);
    const cards = buildSkillsManagerCards({
      records: [record("skill.1", "one"), record("skill.2", "two")],
      skills: [],
      deployments: [
        {
          id: "deploy.1",
          libraryRecordId: "skill.1",
          skillName: "one",
          contentHash: "hash-1",
          targetId: "claude.global.user.0",
          provider: "claude",
          scope: "global",
          targetRoot: "/root",
          targetPath: "/root/one",
          managedPath: "skill-library/skill.1",
          method: "junction",
          deployedAt: "2026-01-01T00:00:00.000Z",
          status: "synced",
        },
      ],
    });
    expect(cardsForScope(cards, "claude").map((card) => card.name)).toEqual(["one"]);
    expect(cardsForScope(cards, null)).toHaveLength(2);
  });

  it("keeps global switch state independent from agent assignments", () => {
    expect(isSkillGloballyEnabled([], "one")).toBe(true);
    expect(withGlobalSkillEnabled([], "one", false)).toEqual(["one"]);
    expect(withGlobalSkillEnabled(["one", "two"], "ONE", true)).toEqual(["two"]);
    expect(
      skillStatusLabel({
        globallyEnabled: false,
        assigned: true,
        unmanaged: false,
        hasConflict: false,
      }),
    ).toBe("全局关闭");
    expect(
      skillStatusLabel({
        globallyEnabled: true,
        assigned: false,
        unmanaged: false,
        hasConflict: false,
      }),
    ).toBe("未分配");
  });
});
