/**
 * Stable identity for the expert instructions carried by an ACP runtime input. Used by the
 * refresh sub-phase to decide whether a runtime must be replaced; it never runs anything.
 */
export function expertRuntimeKey(expertInstructions?: string | null): string {
  const normalized = expertInstructions?.trim() ?? "";
  return normalized.length === 0 ? "none" : `expert:${normalized}`;
}

/** True only when the expert instructions actually change the runtime identity. */
export function expertRuntimeRefreshNeeded(
  activeKey: string,
  expertInstructions?: string | null,
): boolean {
  return expertRuntimeKey(expertInstructions) !== activeKey;
}
