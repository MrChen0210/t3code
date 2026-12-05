import { describe, expect, it } from "vite-plus/test";

import { SUPPORTED_LOCALES } from "./locales";
import en from "./translations/en.json";
import zh from "./translations/zh.json";

const enCatalog = en as Record<string, unknown>;
const zhCatalog = zh as Record<string, unknown>;

/** The Chinese copy for an English source string, found by the catalog key. */
function zhFor(english: string): string | undefined {
  const key = Object.keys(enCatalog).find((candidate) => enCatalog[candidate] === english);
  const value = key === undefined ? undefined : zhCatalog[key];
  return typeof value === "string" ? value : undefined;
}

describe("Chinese-only UI", () => {
  it("offers no English (or other) language option", () => {
    expect(SUPPORTED_LOCALES).toEqual(["zh"]);
  });

  it("translates the recently added settings copy into Chinese", () => {
    for (const english of [
      "Import from Magpie",
      "Auto-sync new providers",
      "Two-step publishing: upload first, then confirm",
      "Confirm and publish",
      "Muse controller",
      "Tools and publishing channels",
    ]) {
      const value = zhFor(english);
      expect(value, english).toBeDefined();
      expect(value, english).toMatch(/[\u4e00-\u9fff]/);
    }
  });

  it("keeps proper nouns untranslated inside the Chinese sentence", () => {
    expect(zhFor("Import from Magpie")).toContain("Magpie");
    expect(zhFor("Muse controller")).toContain("Muse");
    const twoStep = zhFor("Two-step publishing: upload first, then confirm");
    expect(twoStep).toContain("发布");
    expect(twoStep).toContain("上传");
  });

  it("describes what auto-sync actually does, not just the word", () => {
    expect(zhFor("Auto-sync new providers")).toBe("自动同步新增提供方");
    expect(zhFor("Keep their model lists up to date with Magpie.")).toContain("Magpie");
  });
});
