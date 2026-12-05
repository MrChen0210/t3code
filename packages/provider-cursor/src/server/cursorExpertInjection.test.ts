import { describe, expect, it } from "vite-plus/test";

import { makeCursorAgentOptions } from "./adapter.ts";

const base = {
  modelSelection: { instanceId: "i", model: "m" },
  models: [],
  sdkModels: [],
  runtimePolicy: { cwd: "/w", interactionMode: "default", runtimeMode: "default" },
  threadId: "t",
  platform: "linux",
} as never;

describe("Cursor expert system prompt", () => {
  it("does not set a system prompt without an expert", () => {
    expect(makeCursorAgentOptions(base).systemPrompt).toBeUndefined();
  });

  it("puts the expert instructions in the real AgentOptions.systemPrompt field", () => {
    const options = makeCursorAgentOptions({
      ...(base as object),
      expertInstructions: "  # 专家：代码审查专家\n只审不改。 ",
    } as never);
    expect(options.systemPrompt).toBe("# 专家：代码审查专家\n只审不改。");
  });

  it("treats empty and whitespace-only instructions as no expert", () => {
    expect(
      makeCursorAgentOptions({ ...(base as object), expertInstructions: "   " } as never)
        .systemPrompt,
    ).toBeUndefined();
  });
});
