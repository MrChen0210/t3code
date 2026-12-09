import { describe, expect, it } from "vite-plus/test";

import {
  BUILT_IN_EXPERTS,
  composeExpertContext,
  expertRecommendationsFor,
  type ExpertPreset,
  type ExpertTeam,
} from "./expert-context.ts";

const team: ExpertTeam = {
  id: "team.1",
  name: "交付小组",
  description: "实现 + 审查",
  memberIds: ["builtin.fullstack", "builtin.code-review"],
  source: "custom",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("built-in experts", () => {
  it("ships the six required Chinese experts with complete fields", () => {
    expect(BUILT_IN_EXPERTS).toHaveLength(6);
    expect(BUILT_IN_EXPERTS.map((expert) => expert.name)).toEqual([
      "AI Agent 开发工程师",
      "电脑系统诊修专家",
      "网站开发与部署专家",
      "全栈开发专家",
      "代码审查专家",
      "文献调研专家",
    ]);
    for (const expert of BUILT_IN_EXPERTS) {
      expect(expert.source).toBe("builtin");
      expect(expert.description).toMatch(/[\u4e00-\u9fff]/);
      expect(expert.instructions.length).toBeGreaterThan(20);
      expect(expert.initials.length).toBeGreaterThan(0);
    }
    expect(new Set(BUILT_IN_EXPERTS.map((expert) => expert.id)).size).toBe(6);
  });
});

describe("composeExpertContext", () => {
  it("injects a single expert's role instructions without touching user text", () => {
    const context = composeExpertContext({
      selection: { expertId: "builtin.code-review" },
      experts: BUILT_IN_EXPERTS,
    });
    expect(context.developerPrompt).toContain("代码审查专家");
    expect(context.developerPrompt).toContain("不要直接改写代码");
    expect(context.memberIds).toEqual(["builtin.code-review"]);
    // No model is switched by composition.
    expect(context.developerPrompt).not.toContain("model");
  });

  it("keeps a team's members in order with explicit sections", () => {
    const context = composeExpertContext({
      selection: { teamId: "team.1" },
      experts: BUILT_IN_EXPERTS,
      teams: [team],
    });
    expect(context.memberIds).toEqual(["builtin.fullstack", "builtin.code-review"]);
    expect(context.developerPrompt).toContain("成员 1：全栈开发专家");
    expect(context.developerPrompt).toContain("成员 2：代码审查专家");
    expect(context.developerPrompt.indexOf("全栈开发专家")).toBeLessThan(
      context.developerPrompt.indexOf("代码审查专家"),
    );
  });

  it("surfaces conflicting exclusive scopes instead of silently merging", () => {
    const teamWithConflict: ExpertTeam = {
      ...team,
      memberIds: ["builtin.fullstack", "builtin.web-deploy"],
    };
    const context = composeExpertContext({
      selection: { teamId: "team.1" },
      experts: BUILT_IN_EXPERTS,
      teams: [teamWithConflict],
    });
    expect(context.conflicts.length).toBeGreaterThan(0);
    expect(context.conflicts[0]).toContain("implementation");
  });

  it("injects nothing after the expert is removed", () => {
    expect(composeExpertContext({ selection: null, experts: BUILT_IN_EXPERTS })).toEqual({
      developerPrompt: "",
      memberIds: [],
      conflicts: [],
    });
    expect(composeExpertContext({ selection: {}, experts: BUILT_IN_EXPERTS })).toEqual({
      developerPrompt: "",
      memberIds: [],
      conflicts: [],
    });
    expect(
      composeExpertContext({
        selection: { expertId: "missing" },
        experts: BUILT_IN_EXPERTS,
      }),
    ).toEqual({ developerPrompt: "", memberIds: [], conflicts: [] });
  });

  it("does not mutate the expert list or selection it reads", () => {
    const experts: ReadonlyArray<ExpertPreset> = BUILT_IN_EXPERTS;
    const before = JSON.stringify(experts);
    composeExpertContext({ selection: { expertId: "builtin.agent-engineer" }, experts });
    expect(JSON.stringify(experts)).toBe(before);
  });

  it("orders and deduplicates each selected expert's recommendations", () => {
    const recommending: ExpertPreset = {
      ...BUILT_IN_EXPERTS[3]!,
      id: "custom.recommending",
      skillRefs: ["alpha", "Alpha", " beta ", "alpha"],
      connectorRefs: ["github", "web-search", "github"],
    };
    const recommendations = expertRecommendationsFor({
      selection: { expertId: recommending.id },
      experts: [...BUILT_IN_EXPERTS, recommending],
    });
    expect(recommendations.skillRefs).toEqual(["alpha", "beta"]);
    expect(recommendations.connectorRefs).toEqual(["github", "web-search"]);

    const teamRecommendations = expertRecommendationsFor({
      selection: { teamId: "team.recommend" },
      experts: [...BUILT_IN_EXPERTS, recommending],
      teams: [
        {
          ...team,
          id: "team.recommend",
          memberIds: ["builtin.code-review", recommending.id],
        },
      ],
    });
    expect(teamRecommendations.skillRefs).toEqual(["alpha", "beta"]);
    expect(teamRecommendations.connectorRefs).toEqual(["github", "web-search"]);
  });

  it("lists recommended skills as conditional context without granting tools", () => {
    const recommending: ExpertPreset = {
      ...BUILT_IN_EXPERTS[4]!,
      id: "custom.skills",
      skillRefs: ["code-review", "code-review"],
      connectorRefs: ["github"],
    };
    const context = composeExpertContext({
      selection: { expertId: recommending.id },
      experts: [...BUILT_IN_EXPERTS, recommending],
    });
    expect(context.developerPrompt).toContain(
      "推荐技能（仅当当前 Agent 已导入并启用时可用）：code-review",
    );
    expect(context.developerPrompt).not.toContain("已授权");
    expect(context.developerPrompt).not.toContain("github");
  });
});
