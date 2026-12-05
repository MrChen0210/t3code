import { GTProvider } from "gt-react";
import { useSyncExternalStore, type ReactNode } from "react";

import { getFormattingLocale, getI18nSnapshot, subscribeI18n } from "./runtime";

export function useFormattingLocale(): string | undefined {
  return useSyncExternalStore(subscribeI18n, getFormattingLocale);
}

export function I18nProvider({ children }: { readonly children: ReactNode }) {
  const { locale, ready } = useSyncExternalStore(subscribeI18n, getI18nSnapshot);
  // Withhold text until the Chinese catalog is cached: the first frame is Chinese, never English.
  if (!ready) return null;
  return <GTProvider locale={locale}>{children}</GTProvider>;
}
