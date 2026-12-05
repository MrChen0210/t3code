import { describe, expect, it } from "vite-plus/test";

import { expertRuntimeKey, expertRuntimeRefreshNeeded } from "./expertRuntimeKey.ts";

describe("expertRuntimeKey", () => {
  it("treats none, empty and whitespace-only as the same no-expert key", () => {
    expect(expertRuntimeKey()).toBe("none");
    expect(expertRuntimeKey(undefined)).toBe("none");
    expect(expertRuntimeKey("")).toBe("none");
    expect(expertRuntimeKey("   \n\t ")).toBe("none");
    expect(expertRuntimeKey(null)).toBe("none");
  });

  it("is stable for the same instructions and ignores only leading/trailing whitespace", () => {
    const key = expertRuntimeKey("# 专家：代码审查专家\n只审不改。");
    expect(expertRuntimeKey("  # 专家：代码审查专家\n只审不改。\n")).toBe(key);
    expect(expertRuntimeKey("# 专家：代码审查专家\n只审不改。  ")).toBe(key);
  });

  it("changes when the instructions are added, changed, reordered or cleared", () => {
    const a = expertRuntimeKey("# 专家团：组\n成员 1：A\n成员 2：B");
    const b = expertRuntimeKey("# 专家团：组\n成员 1：B\n成员 2：A");
    const c = expertRuntimeKey("# 专家团：组\n成员 1：A\n成员 2：C");
    expect(expertRuntimeKey(undefined)).not.toBe(a);
    expect(b).not.toBe(a);
    expect(c).not.toBe(a);
    expect(expertRuntimeKey(undefined)).not.toBe(a);
  });

  it("preserves internal whitespace instead of collapsing it", () => {
    expect(expertRuntimeKey("A  B")).not.toBe(expertRuntimeKey("A B"));
  });

  it("only requests a refresh when the key actually changes", () => {
    expect(expertRuntimeRefreshNeeded("none", undefined)).toBe(false);
    expect(expertRuntimeRefreshNeeded("none", "  ")).toBe(false);
    const key = expertRuntimeKey("# 专家：A");
    expect(expertRuntimeRefreshNeeded(key, " # 专家：A ")).toBe(false);
    expect(expertRuntimeRefreshNeeded(key, "# 专家：B")).toBe(true);
  });
});
