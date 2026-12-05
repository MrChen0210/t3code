import { describe, expect, it } from "vite-plus/test";

import {
  appendExpertToClaudeSystemPrompt,
  claudeEffectiveQueryPolicyKey,
  type ClaudeRuntimeQueryPolicy,
} from "./ClaudeAdapterV2.ts";

const policy = (expertInstructions?: string): ClaudeRuntimeQueryPolicy => ({
  permissionMode: "default",
  installPermissionCallback: false,
  ...(expertInstructions === undefined ? {} : { expertInstructions }),
});

describe("Claude expert injection", () => {
  it("keeps the existing system prompt unchanged without expert instructions", () => {
    expect(appendExpertToClaudeSystemPrompt("base prompt", "# 专家：代码审查专家")).toBe(
      "base prompt\n\n# 专家：代码审查专家",
    );
  });

  it("appends the expert prompt after the existing file prompt", () => {
    const merged = appendExpertToClaudeSystemPrompt(undefined, "# 专家：文献调研专家\n先核验。");
    expect(merged).toBe("# 专家：文献调研专家\n先核验。");
    expect(merged.indexOf("文献调研专家")).toBeGreaterThanOrEqual(0);
  });

  it("changes the query policy key only when the expert instructions change", () => {
    const base = claudeEffectiveQueryPolicyKey(policy(), {}, undefined);
    const same = claudeEffectiveQueryPolicyKey(policy("A"), {}, undefined);
    const changed = claudeEffectiveQueryPolicyKey(policy("B"), {}, undefined);
    const sameAgain = claudeEffectiveQueryPolicyKey(policy("A"), {}, undefined);

    // Expert instructions participate in the live-query reuse key…
    expect(same).not.toBe(base);
    expect(changed).not.toBe(same);
    // …while an unchanged selection reuses the existing query (no duplicate append).
    expect(sameAgain).toBe(same);
  });
});
