import { describe, expect, it } from "vite-plus/test";

import { startupSplashBackground, startupSplashCss, startupSplashMarkup } from "./startupSplash.ts";

const REQUIRED_TEXTS = ["欢迎回来", "与智能同行，把想法一步步做成现实。", "正在准备你的工作台…"];

describe("startupSplashMarkup", () => {
  it("keeps the fixed copy", () => {
    for (const text of REQUIRED_TEXTS) {
      expect(startupSplashMarkup).toContain(text);
    }
  });

  it("never embeds an app icon image", () => {
    expect(startupSplashMarkup).not.toMatch(/<img\b/i);
    expect(startupSplashMarkup).not.toMatch(/\.(png|jpe?g|svg|ico|webp)\b/i);
  });

  it("exposes a status region and the migration progress slot", () => {
    expect(startupSplashMarkup).toContain('role="status"');
    expect(startupSplashMarkup).toContain('id="boot-shell-progress"');
  });
});

describe("startupSplashCss", () => {
  it("provides light and dark startup backgrounds", () => {
    expect(startupSplashBackground.light).toMatch(/^#[0-9a-f]{6}$/);
    expect(startupSplashBackground.dark).toMatch(/^#[0-9a-f]{6}$/);
    expect(startupSplashCss).toContain("html.dark #boot-shell");
  });

  it("respects reduced motion", () => {
    expect(startupSplashCss).toContain("@media (prefers-reduced-motion: reduce)");
    expect(startupSplashCss).toMatch(
      /@media \(prefers-reduced-motion: reduce\)[\s\S]*animation:\s*none/,
    );
  });

  it("never references icon image assets", () => {
    expect(startupSplashCss).not.toMatch(/url\(/i);
  });
});
