import { describe, expect, it } from "vite-plus/test";

import {
  startupSplashBackground,
  startupSplashCss,
  startupSplashMarkup,
  startupSplashScript,
} from "./startupSplash.ts";

const REQUIRED_TEXTS = ["欢迎回来", "与智能同行，把想法一步步做成现实。", "正在准备你的工作台…"];

describe("startupSplashMarkup", () => {
  it("keeps the fixed copy", () => {
    for (const text of REQUIRED_TEXTS) {
      expect(startupSplashMarkup).toContain(text);
    }
  });

  it("never embeds an app icon or third-party brand mark", () => {
    expect(startupSplashMarkup).not.toMatch(/<img\b/i);
    expect(startupSplashMarkup).not.toMatch(/\.(png|jpe?g|svg|ico|webp)\b/i);
    expect(startupSplashMarkup.toLowerCase()).not.toContain("gemini");
  });

  it("draws the welcome title on a canvas with a readable fallback heading", () => {
    expect(startupSplashMarkup).toContain('<canvas class="startup-ink" aria-hidden="true">');
    expect(startupSplashMarkup).toContain('<h1 class="startup-title">欢迎回来</h1>');
  });

  it("exposes a status region and the migration progress slot", () => {
    expect(startupSplashMarkup).toContain('role="status"');
    expect(startupSplashMarkup).toContain('id="boot-shell-progress"');
  });

  it("offers a click-to-skip control", () => {
    expect(startupSplashMarkup).toContain('class="startup-skip"');
    expect(startupSplashMarkup).toContain('aria-label="跳过启动动画"');
  });
});

describe("startupSplashCss", () => {
  it("uses a pure black cinematic backdrop", () => {
    expect(startupSplashBackground.light).toBe("#000000");
    expect(startupSplashBackground.dark).toBe("#000000");
    expect(startupSplashCss).toContain("background: #000000");
  });

  it("keeps the dark theme selector wired for theme boot", () => {
    expect(startupSplashCss).toContain("html.dark #boot-shell");
  });

  it("respects reduced motion", () => {
    expect(startupSplashCss).toContain("@media (prefers-reduced-motion: reduce)");
    expect(startupSplashCss).toMatch(
      /@media \(prefers-reduced-motion: reduce\)[\s\S]*animation:\s*none/,
    );
    expect(startupSplashCss).toContain("startup-fade-in");
  });

  it("never references icon image assets", () => {
    expect(startupSplashCss).not.toMatch(/url\(/i);
  });
});

describe("startupSplashScript", () => {
  it("animates with requestAnimationFrame and honours reduced motion", () => {
    expect(startupSplashScript).toContain("requestAnimationFrame");
    expect(startupSplashScript).toContain("prefers-reduced-motion: reduce");
  });

  it("supports skipping without a progress percentage", () => {
    expect(startupSplashScript).toContain('addEventListener("click", skipIntro)');
    expect(startupSplashScript).not.toMatch(/percent|进度条/i);
  });

  it("never references icon image assets", () => {
    expect(startupSplashScript).not.toMatch(/url\(/i);
    expect(startupSplashScript).not.toMatch(/<img\b/i);
  });
});
