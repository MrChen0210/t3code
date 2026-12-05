import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const settings = vi.hoisted(() => ({ language: "system" }));

vi.mock("gt-react", () => ({
  getTranslationsSnapshot: async (locale: string) => ({ [locale]: { greeting: locale } }),
}));
vi.mock("../hooks/useSettings", () => ({
  getClientSettings: () => settings,
  subscribeClientSettings: () => () => {},
}));
vi.mock("./initializeI18n", () => ({ initializeI18n: () => {} }));
vi.mock("./messages", () => ({ setActiveLocale: () => {} }));

describe("startI18n", () => {
  let languages: string[];

  beforeEach(() => {
    vi.resetModules();
    languages = ["en-US"];
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("navigator", {
      get languages() {
        return languages;
      },
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  // The UI is Chinese only: a saved en/system/removed value all show Chinese, and text is
  // withheld until the Chinese catalog loads so the first frame is never English.
  it.each(["system", "en", "de", "zh"])(
    "language %s resolves to Simplified Chinese",
    async (language) => {
      settings.language = language;
      const { getI18nSnapshot, startI18n, whenLocaleReady } = await import("./runtime");
      expect(getI18nSnapshot()).toMatchObject({ locale: "zh", ready: false });

      startI18n();
      await whenLocaleReady();
      expect(getI18nSnapshot()).toMatchObject({
        locale: "zh",
        formattingLocale: "zh-CN",
        ready: true,
      });

      languages = ["fr-CA", "en-US"];
      window.dispatchEvent(new Event("languagechange"));
      await whenLocaleReady();
      expect(getI18nSnapshot()).toMatchObject({
        locale: "zh",
        formattingLocale: "zh-CN",
        ready: true,
      });
    },
  );
});
