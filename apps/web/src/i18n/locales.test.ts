import { describe, expect, it } from "vite-plus/test";

import { resolveWebLocaleSelection } from "./locales";

describe("resolveWebLocaleSelection", () => {
  it.each([
    // Chinese only: every saved/legacy value resolves to Simplified Chinese with zh-CN formats.
    ["system", ["en-GB"]],
    ["en", ["en-US"]],
    ["de", ["de-DE"]],
    ["zh", ["zh-CN"]],
    ["", []],
  ] as const)("%s always resolves to Chinese", (language, browserLocales) => {
    expect(resolveWebLocaleSelection(language, browserLocales)).toEqual({
      catalogLocale: "zh",
      formattingLocale: "zh-CN",
    });
  });

  it("ignores the desktop OS languages for the UI language", () => {
    expect(resolveWebLocaleSelection("system", ["en-US"], ["fr-FR", "fr"])).toEqual({
      catalogLocale: "zh",
      formattingLocale: "zh-CN",
    });
  });
});
