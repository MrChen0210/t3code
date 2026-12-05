import { describe, expect, it } from "vite-plus/test";

import {
  BUILT_IN_EXPERTS as CLIENT_BUILT_INS,
  composeExpertContext as composeFromClient,
  type ExpertTeam,
} from "./expert-context.ts";
import {
  BUILT_IN_EXPERTS as CONTRACT_BUILT_INS,
  composeExpertContext as composeFromContracts,
} from "@t3tools/contracts";

const team: ExpertTeam = {
  id: "team.consistency",
  name: "一致性小组",
  description: "实现 + 审查",
  memberIds: ["builtin.fullstack", "builtin.web-deploy"],
  source: "custom",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
};

describe("contracts is the single composition implementation", () => {
  it("re-exports the same built-in experts", () => {
    expect(CLIENT_BUILT_INS).toBe(CONTRACT_BUILT_INS);
    expect(CLIENT_BUILT_INS).toHaveLength(6);
  });

  it("produces identical single-expert results", () => {
    const input = {
      selection: { expertId: "builtin.code-review" },
      experts: CONTRACT_BUILT_INS,
    } as const;
    expect(composeFromClient(input)).toEqual(composeFromContracts(input));
    expect(composeFromClient(input).developerPrompt).toContain("代码审查专家");
  });

  it("produces identical ordered teams and surfaces the same conflicts", () => {
    const input = {
      selection: { teamId: "team.consistency" },
      experts: CONTRACT_BUILT_INS,
      teams: [team],
    } as const;
    const a = composeFromClient(input);
    const b = composeFromContracts(input);
    expect(a).toEqual(b);
    expect(a.memberIds).toEqual(["builtin.fullstack", "builtin.web-deploy"]);
    // Both share the "implementation" exclusive scope, so the conflict is reported.
    expect(a.conflicts.length).toBeGreaterThan(0);
  });
});
