import type { ProviderInstanceConfig, ServerSettings } from "@t3tools/contracts";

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

/** The Magpie gateway port an aggregate's launchArgs already point at; defaults to 3425. */
export function legacyMagpiePort(instance: ProviderInstanceConfig | undefined): number {
  const config = asRecord(instance?.config);
  const launchArgs = typeof config?.launchArgs === "string" ? config.launchArgs : "";
  const match = launchArgs.match(/(?:127\.0\.0\.1|localhost|\[::1\]):(\d{1,5})/u);
  const port = match ? Number(match[1]) : NaN;
  return Number.isInteger(port) && port >= 1 && port <= 65_535 ? port : 3425;
}

/** Codex（Magpie）/ 豆包工作（Magpie）/ Antigravity（Magpie）… */
export function magpieSupplierBaseName(key: string, fallback: string): string {
  return key === "codex" ? "Codex" : fallback;
}

export function magpieSplitDisplayName(key: string, fallback: string): string {
  return `${magpieSupplierBaseName(key, fallback)}（Magpie）`;
}

export interface LegacyMagpieMigration {
  readonly settings: ServerSettings;
  readonly removed: ReadonlyArray<string>;
  readonly migrated: ReadonlyArray<string>;
  readonly changed: boolean;
}

/**
 * Load-time migration: drop the old Claude-Agent aggregate, and turn magpie-codex into an offline
 * split so it never shows as the "magpie · Codex" carrier; the next sync fills or drops it.
 */
export function migrateLegacyMagpieAggregates(settings: ServerSettings): LegacyMagpieMigration {
  const providerInstances: Record<string, ProviderInstanceConfig> = {
    ...settings.providerInstances,
  };
  const removed: string[] = [];
  const migrated: string[] = [];
  let changed = false;
  for (const [id, instance] of Object.entries(providerInstances)) {
    const kind = legacyMagpieAggregateKind(instance);
    if (!kind) continue;
    changed = true;
    if (kind === "codex") {
      providerInstances[id] = {
        ...instance,
        displayName: magpieSplitDisplayName("codex", instance.displayName ?? "Codex"),
        enabled: instance.enabled ?? true,
        config: {
          magpie: {
            key: "codex",
            port: legacyMagpiePort(instance),
            state: "offline",
            autoSync: true,
            models: [],
            legacyAggregate: true,
          },
        },
      } as ProviderInstanceConfig;
      migrated.push(id);
    } else {
      delete providerInstances[id];
      removed.push(id);
    }
  }
  return changed
    ? {
        settings: {
          ...settings,
          providerInstances: providerInstances as ServerSettings["providerInstances"],
        },
        removed,
        migrated,
        changed: true,
      }
    : { settings, removed: [], migrated: [], changed: false };
}
