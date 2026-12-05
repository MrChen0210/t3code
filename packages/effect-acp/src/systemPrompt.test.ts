import { describe, expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";

import { SystemPrompt } from "./_generated/schema.gen.ts";

const encodeSystemPrompt = Schema.encodeSync(SystemPrompt);
const decodeSystemPrompt = Schema.decodeUnknownSync(SystemPrompt);

describe("ACP SystemPrompt schema", () => {
  it("encodes append text content", () => {
    const encoded = encodeSystemPrompt({
      mode: "append",
      content: [{ type: "text", text: "# 专家：A" }],
    });
    expect(encoded).toEqual({
      mode: "append",
      content: [{ type: "text", text: "# 专家：A" }],
    });
  });

  it("rejects override mode (FX does not advertise it)", () => {
    expect(() =>
      decodeSystemPrompt({
        mode: "override",
        content: [{ type: "text", text: "x" }],
      }),
    ).toThrow();
  });
});
