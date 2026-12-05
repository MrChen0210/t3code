import gtConfig from "../../gt.config.json";

// English stays only as GT's internal source-key language; Simplified Chinese is the only UI
// language shipped and offered.
export const SOURCE_LOCALE = gtConfig.defaultLocale;
export const DEFAULT_LOCALE = "zh";
export const SUPPORTED_LOCALES: ReadonlyArray<string> = ["zh"];
