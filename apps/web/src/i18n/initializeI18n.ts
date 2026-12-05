import { initializeGT } from "gt-react";

import { SOURCE_LOCALE, SUPPORTED_LOCALES } from "./locales";

// English is the source text, so it never loads a chunk; Chinese loads its catalog.
async function loadTranslations(locale: string): Promise<unknown> {
  if (locale === SOURCE_LOCALE) return {};
  const module: { default: unknown } = await import(`./translations/${locale}.json`);
  return module.default;
}

/** Sets up GT's singletons. `<I18nProvider>` names the locale and GT loads its catalog. */
export function initializeI18n(): void {
  initializeGT({
    defaultLocale: SOURCE_LOCALE,
    locales: [...SUPPORTED_LOCALES],
    loadTranslations,
  });
}
