import type { ProviderInstanceConfig } from "@t3tools/contracts";

/**
 * The Magpie split instances store their upstream metadata under `config.magpie`. A legacy
 * aggregate predates that shape: it is a Codex / Claude-Agent instance that reached Magpie only
 * through `launchArgs`, so it has no split metadata and must be cleaned or migrated.
 */
export type LegacyMagpieAggregateKind = "codex" | "claude";

const LOOPBACK_GATEWAY = /(?:127\.0\.0\.1|localhost|\[::1\]):3425/u;
const ANY_LOOPBACK = /(?:127\.0\.0\.1|localhost|\[::1\]):\d+/u;

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** New split instances carry `config.magpie`; those are never treated as aggregates. */
function hasMagpieSplitMetadata(config: unknown): boolean {
  const record = asRecord(config);
  return record !== undefined && asRecord(record.magpie) !== undefined;
}

/**
 * Classify a stored provider instance as a legacy Magpie aggregate. Detection is by launch shape,
 * not by display name, so a renamed aggregate is still found. Any instance that already carries
 * split metadata is excluded first.
 */
export function legacyMagpieAggregateKind(
  instance: ProviderInstanceConfig | undefined,
  instanceId?: string,
): LegacyMagpieAggregateKind | undefined {
  if (!instance || hasMagpieSplitMetadata(instance.config)) return undefined;
  const config = asRecord(instance.config);
  if (!config) return undefined;
  const launchArgs = typeof config.launchArgs === "string" ? config.launchArgs : "";
  if (launchArgs.length === 0) return undefined;
  const driver = String(instance.driver);
  if (driver === "codex") {
    // `model_providers.magpie.* base_url="http://127.0.0.1:3425/v1"`.
    if (/magpie/iu.test(launchArgs) && ANY_LOOPBACK.test(launchArgs)) return "codex";
    if (
      instanceId === "magpie-codex" &&
      /(?:^|\s|["'])model_provider\s*=\s*\\?["']magpie\\?["']/iu.test(launchArgs)
    ) {
      return "codex";
    }
    return undefined;
  }
  if (driver === "claudeAgent") {
    // `ANTHROPIC_BASE_URL":"http://127.0.0.1:3425"`.
    if (/anthropic_base_url/iu.test(launchArgs) && LOOPBACK_GATEWAY.test(launchArgs))
      return "claude";
    return undefined;
  }
  return undefined;
}

/** Codex（Magpie）/ 豆包工作（Magpie）/ Antigravity（Magpie）… */
export function magpieSupplierBaseName(key: string, fallback: string): string {
  return key === "codex" ? "Codex" : fallback;
}

export function magpieSplitDisplayName(key: string, fallback: string): string {
  return `${magpieSupplierBaseName(key, fallback)}（Magpie）`;
}
