import { describe, expect, it } from "vite-plus/test";

import { composeExpertSkillsPrompt } from "./experts.ts";

describe("composeExpertSkillsPrompt", () => {
  it("leaves the role prompt unchanged when no skills apply", () => {
    expect(composeExpertSkillsPrompt("# Expert\nReview carefully.", [])).toBe(
      "# Expert\nReview carefully.",
    );
  });

  it("appends effective skills in the given order", () => {
    const prompt = composeExpertSkillsPrompt("# Expert\nReview carefully.", [
      { name: "skill-a", instructions: "First instructions" },
      { name: "skill-b", instructions: "Second instructions" },
    ]);
    expect(prompt.startsWith("# Expert\nReview carefully.")).toBe(true);
    expect(prompt).toContain("# Effective skills");
    expect(prompt.indexOf("## skill-a")).toBeLessThan(prompt.indexOf("## skill-b"));
    expect(prompt).toContain("First instructions");
    expect(prompt).toContain("Second instructions");
  });

  it("trims skill instructions and skips an empty role prompt", () => {
    const prompt = composeExpertSkillsPrompt("", [
      { name: "skill-a", instructions: "  padded instructions  " },
    ]);
    expect(prompt.startsWith("# Effective skills")).toBe(true);
    expect(prompt).toContain("## skill-a\npadded instructions");
  });
});
