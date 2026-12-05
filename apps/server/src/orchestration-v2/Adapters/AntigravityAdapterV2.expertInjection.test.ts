import { describe, expect, it } from "vite-plus/test";

import { appendAntigravitySessionSystemPrompt } from "./AntigravityAdapterV2.ts";
import { antigravitySessionMeta } from "../../provider/acp/AntigravityAcpSupport.ts";

const BASE = "PR linking instructions.";
const appendCapableInitialize = {
  agentCapabilities: { _meta: { antigravity: { systemPrompt: { append: true } } } },
} as never;

const metaAppend = (meta: unknown): string | undefined =>
  (meta as { antigravity?: { systemPrompt?: { append?: string } } } | undefined)?.antigravity
    ?.systemPrompt?.append;

describe("appendAntigravitySessionSystemPrompt", () => {
  it("keeps the original append unchanged without an expert", () => {
    expect(appendAntigravitySessionSystemPrompt(BASE, undefined)).toBe(BASE);
    expect(appendAntigravitySessionSystemPrompt(BASE, "")).toBe(BASE);
    expect(appendAntigravitySessionSystemPrompt(BASE, "  \n\t ")).toBe(BASE);
  });

  it("appends the expert instructions after the existing append", () => {
    const merged = appendAntigravitySessionSystemPrompt(BASE, "# 专家：代码审查专家\n只审不改。");
    expect(merged).toBe(`${BASE}\n\n# 专家：代码审查专家\n只审不改。`);
    expect(merged.indexOf("PR linking instructions.")).toBeLessThan(merged.indexOf("代码审查专家"));
  });

  it("does not duplicate the expert segment within one runtime input", () => {
    const merged = appendAntigravitySessionSystemPrompt(BASE, "# 专家：A");
    const mergedAgain = appendAntigravitySessionSystemPrompt(merged, undefined);
    expect(mergedAgain).toBe(merged);
  });

  it("carries the merged prompt into the ACP newSession _meta", () => {
    const merged = appendAntigravitySessionSystemPrompt(BASE, "# 专家：代码审查专家");
    const meta = antigravitySessionMeta(appendCapableInitialize, merged);
    expect(metaAppend(meta)).toBe(merged);
    expect(metaAppend(meta)).toContain("PR linking instructions.");
    expect(metaAppend(meta)).toContain("代码审查专家");
  });

  it("keeps the original append in _meta when the expert is cleared", () => {
    const merged = appendAntigravitySessionSystemPrompt(BASE, "   ");
    expect(merged).toBe(BASE);
    expect(metaAppend(antigravitySessionMeta(appendCapableInitialize, merged))).toBe(BASE);
  });
});
