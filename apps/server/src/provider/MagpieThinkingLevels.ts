import type { ProviderOptionDescriptor } from "@t3tools/contracts";

const MAGPIE_REASONING_OPTION_ID = "reasoningEffort";

/** Trim, drop empties and case-insensitive duplicates, but keep Magpie's own level text verbatim. */
export function magpieReasoningLevels(levels: ReadonlyArray<string>): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of levels) {
    const level = value.trim();
    if (level.length === 0) continue;
    const key = level.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(level);
  }
  return result;
}

/**
 * Magpie's reasoning levels are shown and used exactly as supplied: the option id and label are the
 * raw level text, with no added, removed or renamed tiers, and no native level vocabulary.
 */
export function magpieReasoningOptionDescriptor(
  levelsInput: ReadonlyArray<string>,
): ProviderOptionDescriptor | undefined {
  const levels = magpieReasoningLevels(levelsInput);
  if (levels.length === 0) return undefined;
  const defaultLevel = levels.find((level) => level.toLowerCase() === "medium") ?? levels[0];
  return {
    id: MAGPIE_REASONING_OPTION_ID,
    label: "Reasoning",
    type: "select",
    role: "reasoning",
    options: levels.map((level) => ({
      id: level,
      label: level,
      isDefault: level === defaultLevel,
    })),
  };
}
