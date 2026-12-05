export const SYSTEM_LANGUAGE = "system";

// The app ships only Simplified Chinese and English. Names stay in their own language so a
// user can find theirs from any UI language.
const NATIVE_LANGUAGE_NAMES: Readonly<Record<string, string>> = {
  en: "English",
  zh: "中文（简体）",
};

export function nativeLanguageName(locale: string): string {
  return NATIVE_LANGUAGE_NAMES[locale] ?? locale;
}

/**
 * Saved setting to active locale. Only Simplified Chinese and English are supported, and the UI
 * default is Chinese: a saved supported language wins ("en" keeps English), while "system", an
 * unknown value, or a removed language falls back to `fallback` (Chinese). The host's regional
 * tag is still returned as the formatting locale so dates and numbers stay regional.
 */
export function resolveLocale(
  language: string,
  systemLocales: ReadonlyArray<string>,
  supported: ReadonlyArray<string>,
  fallback: string,
): string {
  return resolveLocaleSelection(language, systemLocales, supported, fallback).catalogLocale;
}

/** Keep the host's tag for regional formats while the catalog stays Chinese or English. */
export function resolveLocaleSelection(
  language: string,
  systemLocales: ReadonlyArray<string>,
  supported: ReadonlyArray<string>,
  fallback: string,
): { readonly catalogLocale: string; readonly formattingLocale: string } {
  if (supported.includes(language)) return { catalogLocale: language, formattingLocale: language };
  const regional = systemLocales.map((tag) => tag.trim().replaceAll("_", "-")).find(Boolean);
  return { catalogLocale: fallback, formattingLocale: regional ?? fallback };
}
