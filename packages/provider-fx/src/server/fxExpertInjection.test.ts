import { describe, expect, it } from "vite-plus/test";

import { fxExpertSystemPrompt } from "./adapter.ts";

describe("fxExpertSystemPrompt", () => {
  it("does not send systemPrompt without an expert", () => {
    expect(fxExpertSystemPrompt(undefined)).toBeUndefined();
    expect(fxExpertSystemPrompt("")).toBeUndefined();
    expect(fxExpertSystemPrompt("  \n\t ")).toBeUndefined();
  });

  it("maps an expert to ACP append text content", () => {
    expect(fxExpertSystemPrompt("  # 专家：代码审查专家\n只审不改。 ")).toEqual({
      mode: "append",
      content: [{ type: "text", text: "# 专家：代码审查专家\n只审不改。" }],
    });
  });

  it("never emits override mode", () => {
    expect(fxExpertSystemPrompt("# 专家团：组\n成员 1：A")?.mode).toBe("append");
  });
});
