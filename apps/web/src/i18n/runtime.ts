import { getTranslationsSnapshot } from "gt-react";

import { getClientSettings, subscribeClientSettings } from "../hooks/useSettings";
import { initializeI18n } from "./initializeI18n";
import { DEFAULT_LOCALE, resolveWebLocaleSelection } from "./locales";
import { setActiveLocale } from "./messages";

export interface I18nSnapshot {
  readonly locale: string;
  readonly formattingLocale: string | undefined;
  /** False until the Chinese catalog is cached; the app shows its splash instead of English. */
  readonly ready: boolean;
}

const listeners = new Set<() => void>();
// The UI is Chinese only; until the catalog loads the provider renders no text, never English.
let snapshot: I18nSnapshot = { locale: DEFAULT_LOCALE, formattingLocale: "zh-CN", ready: false };
let requestedLocale: ReturnType<typeof resolveWebLocaleSelection> = {
  catalogLocale: DEFAULT_LOCALE,
  formattingLocale: "zh-CN",
};

function notify(): void {
  for (const listener of listeners) listener();
}

function activateLocale(locale: string): void {
  if (requestedLocale.catalogLocale !== locale) return;
  const { formattingLocale } = requestedLocale;
  if (
    snapshot.locale === locale &&
    snapshot.formattingLocale === formattingLocale &&
    snapshot.ready
  )
    return;
  snapshot = { locale, formattingLocale, ready: true };
  setActiveLocale(locale);
  notify();
}

function applyLanguageSetting(): void {
  // Every saved legacy value (en, system, corrupt, missing) resolves to Simplified Chinese.
  requestedLocale = resolveWebLocaleSelection(
    getClientSettings().language,
    navigator.languages,
    window.desktopBridge?.getPreferredSystemLanguages(),
  );
  void whenLocaleReady();
}

export function startI18n(): void {
  initializeI18n();
  subscribeClientSettings(applyLanguageSetting);
  window.addEventListener("languagechange", applyLanguageSetting);
  applyLanguageSetting();
}

/**
 * Resolves once the requested locale's catalog is in GT's cache. The provider withholds text
 * until then, so the first rendered frame is Chinese and never the English source.
 */
export function whenLocaleReady(): Promise<void> {
  const locale = requestedLocale.catalogLocale;
  const activate = () => activateLocale(locale);
  return getTranslationsSnapshot(locale).then(activate, activate);
}

/** Test-only: render a locale without the app's async load (the web harness renders English). */
export function __setI18nForTests(locale: string, formattingLocale: string = locale): void {
  snapshot = { locale, formattingLocale, ready: true };
  setActiveLocale(locale);
  notify();
}

export function subscribeI18n(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getI18nSnapshot(): I18nSnapshot {
  return snapshot;
}

export function getFormattingLocale(): string | undefined {
  return snapshot.formattingLocale;
}
