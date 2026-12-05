import { describe, expect, it } from "vite-plus/test";

import { resolveLocaleSelection } from "./locales.ts";

const SUPPORTED = ["zh", "en"];

describe("resolveLocaleSelection", () => {
  it("uses an explicit supported language, otherwise the Chinese default", () => {
    expect(resolveLocaleSelection("en", [], SUPPORTED, "zh")).toEqual({
      catalogLocale: "en",
      formattingLocale: "en",
    });
    expect(resolveLocaleSelection("zh", [], SUPPORTED, "zh")).toEqual({
      catalogLocale: "zh",
      formattingLocale: "zh",
    });
  });

  it.each([
    // No auto-detection any more: a system/removed setting falls back to Chinese; the host tag
    // is kept only as the regional formatting locale.
    ["system", ["en-US"], "zh", "en-US"],
    ["system", ["zh-TW"], "zh", "zh-TW"],
    ["system", ["de-DE", "en-US"], "zh", "de-DE"],
    ["de", ["de-DE"], "zh", "de-DE"],
    ["fr", ["fr-FR"], "zh", "fr-FR"],
  ] as const)(
    "%s with system languages %j",
    (language, systemLocales, catalogLocale, formattingLocale) => {
      expect(resolveLocaleSelection(language, systemLocales, SUPPORTED, "zh")).toEqual({
        catalogLocale,
        formattingLocale,
      });
    },
  );
});
