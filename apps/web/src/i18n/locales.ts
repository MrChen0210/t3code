import gtConfig from "../../gt.config.json";

// The UI ships only Simplified Chinese. English remains only as GT's internal source-key
// language (message hashes); it is never offered or loaded as a UI language.
export const SOURCE_LOCALE = gtConfig.defaultLocale;
export const DEFAULT_LOCALE = "zh";
export const SUPPORTED_LOCALES: ReadonlyArray<string> = ["zh"];

export function resolveWebLocaleSelection(
  _language: string,
  _browserLocales: ReadonlyArray<string>,
  _systemLocales: ReadonlyArray<string> = [],
) {
  // Every saved/legacy value (en, system, corrupt, missing) resolves to Simplified Chinese;
  // dates and numbers use zh-CN.
  return { catalogLocale: DEFAULT_LOCALE, formattingLocale: "zh-CN" };
}
