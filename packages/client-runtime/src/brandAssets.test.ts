import { describe, expect, it } from "vite-plus/test";

import { BRAND_ASSETS } from "./brandAssets.ts";

describe("Magpie-only brand assets", () => {
  it("covers every audited Magpie-only brand with exact LobeHub geometry", () => {
    for (const brand of [
      "codearts",
      "doubao",
      "glm",
      "deepseek",
      "kimi",
      "qwen",
      "mimo",
      "minimax",
      "stepfun",
      "gemini",
    ]) {
      expect(BRAND_ASSETS[brand as keyof typeof BRAND_ASSETS], brand).toBeDefined();
      expect(BRAND_ASSETS[brand as keyof typeof BRAND_ASSETS]?.viewBox).toBe("0 0 24 24");
    }
  });

  it("never carries native Codex/Claude/Antigravity or unconfirmed brands", () => {
    for (const brand of ["openai", "gpt", "claude", "antigravity", "awsquick", "unknown"]) {
      expect(BRAND_ASSETS[brand as keyof typeof BRAND_ASSETS], brand).toBeUndefined();
    }
  });
});
