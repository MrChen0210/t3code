import { describe, expect, it } from "vite-plus/test";

import { appendExpertSystemInstructions } from "./adapter.ts";

describe("appendExpertSystemInstructions", () => {
  it("leaves the existing system prompt unchanged without expert instructions", () => {
    expect(appendExpertSystemInstructions("base system", undefined)).toBe("base system");
  });

  it("appends expert instructions after the existing system prompt", () => {
    const merged = appendExpertSystemInstructions(
      "base system",
      "# 专家：代码审查专家\n只审不改。",
    );
    expect(merged).toBe("base system\n\n# 专家：代码审查专家\n只审不改。");
    expect(merged.indexOf("base system")).toBeLessThan(merged.indexOf("代码审查专家"));
  });
});
