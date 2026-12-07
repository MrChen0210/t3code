import { describe, expect, it } from "vite-plus/test";

import {
  resolveSidebarHeaderBackdropVariant,
  resolveSidebarStageBackdropVariant,
} from "./SidebarStageBackdrop";

describe("sidebar header backdrop", () => {
  it("keeps stage artwork for Dev and Nightly", () => {
    expect(resolveSidebarHeaderBackdropVariant("Dev")).toBe("dev");
    expect(resolveSidebarHeaderBackdropVariant("Nightly")).toBe("nightly");
    expect(resolveSidebarHeaderBackdropVariant("Beta", "dev-artwork")).toBe("dev");
  });

  it("uses the brand backdrop for stable channels instead of leaving the header plain", () => {
    expect(resolveSidebarStageBackdropVariant("Latest")).toBeNull();
    expect(resolveSidebarHeaderBackdropVariant("Latest")).toBe("brand");
    expect(resolveSidebarHeaderBackdropVariant("Beta")).toBe("brand");
    expect(resolveSidebarHeaderBackdropVariant("Beta", "none")).toBe("brand");
    expect(resolveSidebarHeaderBackdropVariant("Beta", "pill")).toBe("brand");
  });
});
