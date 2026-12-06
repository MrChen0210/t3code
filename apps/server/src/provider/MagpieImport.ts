import { ProviderDriverKind, ProviderInstanceId, type MagpiePreview } from "@t3tools/contracts";
import { MagpieCodexSettings, type ServerSettings } from "@t3tools/contracts/settings";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { ServerSettingsService } from "../serverSettings.ts";
import { discoverMagpie, stableMagpieInstanceId } from "./MagpieDiscovery.ts";
import {
  legacyMagpieAggregateKind,
  legacyMagpiePort,
  magpieSplitDisplayName,
  magpieSupplierBaseName,
} from "./magpieAggregates.ts";

type Discovery = Awaited<ReturnType<typeof discoverMagpie>>;
type ImportSelection = { readonly keys: ReadonlyArray<string>; readonly autoSync: boolean };
const decodeMetadata = Schema.decodeUnknownOption(MagpieCodexSettings);
const magpieSyncGate = Semaphore.makeUnsafe(1);

function configFields(config: unknown): Record<string, unknown> {
  return typeof config === "object" && config !== null && !Array.isArray(config)
    ? { ...config }
    : {};
}

type StoredInstance = ServerSettings["providerInstances"][ProviderInstanceId];
type StoredInstanceMap = Record<string, StoredInstance>;

function importedInstances(providerInstances: StoredInstanceMap) {
  return Object.entries(providerInstances).flatMap(([id, instance]) => {
    if (!instance || instance.driver !== "codex") return [];
    const fields = configFields(instance.config);
    const magpie = decodeMetadata(fields.magpie);
    if (magpie._tag === "Some") return [{ id, instance, fields, metadata: magpie.value }];
    // A config an older build wrote may not decode; its key still owns this supplier.
    const key =
      typeof fields.magpie === "object" && fields.magpie !== null
        ? (fields.magpie as { key?: unknown }).key
        : undefined;
    return typeof key === "string" && key.trim()
      ? [
          {
            id,
            instance,
            fields,
            metadata: {
              key,
              autoSync: true,
              port: 3425,
              state: "offline" as const,
              models: [],
            },
          },
        ]
      : [];
  });
}

/**
 * Reconcile imported Magpie split providers with a discovery result. Native providers never
 * suppress a Magpie upstream: Codex, Antigravity, Claude … each become an independent
 * `上游名（Magpie）` instance with its own catalog and connection state.
 */
export function reconcileMagpieSettings(
  settings: ServerSettings,
  discovery: Discovery | null,
  selection?: ImportSelection,
): ServerSettings {
  const groups = new Map(discovery?.groups.map((group) => [group.key, group]));
  const selected = new Set(selection?.keys);
  const providerInstances: StoredInstanceMap = { ...settings.providerInstances };
  const removedProviderInstances = { ...settings.removedProviderInstances };
  let changed = false;

  // 1. Legacy combined Magpie aggregates never survive as carriers. The Claude-Agent aggregate is
  //    dropped; the Codex aggregate becomes an offline split marker (or a real split when Magpie
  //    still offers Codex, or is dropped when it no longer does).
  for (const [id, instance] of Object.entries(providerInstances)) {
    const kind = legacyMagpieAggregateKind(instance);
    if (!kind) continue;
    changed = true;
    if (kind === "claude") {
      delete providerInstances[id];
      continue;
    }
    const codexGroup = discovery?.groups.find((group) => group.key === "codex");
    if (discovery && codexGroup) {
      providerInstances[id] = {
        ...instance,
        displayName: magpieSplitDisplayName("codex", codexGroup.name),
        enabled: instance.enabled ?? true,
        config: {
          magpie: {
            key: "codex",
            port: discovery.port,
            state: "ready",
            autoSync: true,
            models: codexGroup.models,
          },
        },
      } as StoredInstance;
    } else if (discovery) {
      delete providerInstances[id];
    } else {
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
      } as StoredInstance;
    }
  }

  // 2. Refresh every already-imported split from the current discovery result.
  const imported = importedInstances(providerInstances);
  for (const { id, instance, fields, metadata } of imported) {
    const group = groups.get(metadata.key);
    // A migrated Codex aggregate whose supplier Magpie no longer offers is dropped, so Magpie
    // offering only CodeArts/豆包 work leaves exactly those two Magpie providers.
    if (metadata.legacyAggregate === true && discovery && !group) {
      delete providerInstances[id];
      changed = true;
      continue;
    }
    const explicitlySelected = selected.has(metadata.key);
    if (!metadata.autoSync && !explicitlySelected) continue;
    const next = {
      ...metadata,
      autoSync: explicitlySelected ? selection!.autoSync : metadata.autoSync,
      port: discovery?.port ?? metadata.port,
      state: (!discovery ? "offline" : group ? "ready" : "empty") as "ready" | "offline" | "empty",
      models: discovery ? (group?.models ?? []) : metadata.models,
    } as Record<string, unknown>;
    if (group) delete next.legacyAggregate;
    if (JSON.stringify(metadata) !== JSON.stringify(next)) {
      providerInstances[id] = { ...instance, config: { ...fields, magpie: next } };
      changed = true;
    }
  }

  // 3. Add newly selected groups. No native provider suppresses a Magpie supplier here.
  for (const group of groups.values()) {
    if (
      !selection ||
      !selected.has(group.key) ||
      imported.some(({ metadata }) => metadata.key === group.key)
    )
      continue;
    const base = stableMagpieInstanceId(group.key);
    let id = base;
    for (let suffix = 2; Object.hasOwn(providerInstances, id); suffix += 1)
      id = `${base}-${suffix}`;
    providerInstances[id] = {
      driver: ProviderDriverKind.make("codex"),
      displayName: magpieSplitDisplayName(group.key, group.name),
      enabled: true,
      config: {
        magpie: {
          key: group.key,
          port: discovery!.port,
          state: "ready",
          autoSync: selection.autoSync,
          models: group.models,
        } satisfies MagpieCodexSettings,
      },
    };
    delete removedProviderInstances[ProviderInstanceId.make(id)];
    changed = true;
  }

  return changed
    ? {
        ...settings,
        providerInstances: providerInstances as ServerSettings["providerInstances"],
        removedProviderInstances,
      }
    : settings;
}

function toPreview(settings: ServerSettings, discovery: Discovery | null): MagpiePreview {
  const imported = importedInstances(settings.providerInstances as StoredInstanceMap);
  const groups: MagpiePreview["groups"][number][] = (discovery?.groups ?? []).map((group) => {
    const existing = imported.find(({ metadata }) => metadata.key === group.key);
    return {
      key: group.key,
      name: magpieSupplierBaseName(group.key, group.name),
      models: group.models.map(({ id, name }) => ({ id, name })),
      imported: existing !== undefined,
      autoSync: existing?.metadata.autoSync ?? true,
    };
  });
  // Imported providers missing from the current discovery (offline) still need a row.
  for (const { instance, metadata } of imported) {
    if (groups.some(({ key }) => key === metadata.key)) continue;
    groups.push({
      key: metadata.key,
      name: magpieSupplierBaseName(metadata.key, instance.displayName ?? metadata.key),
      models: [],
      imported: true,
      autoSync: metadata.autoSync,
    });
  }
  return {
    status: discovery === null ? "unavailable" : "ready",
    groups,
    skipped: [...(discovery?.skipped ?? [])].sort(),
    legacyAggregate: false,
  };
}

export const synchronizeMagpie = Effect.fn("MagpieImport.synchronize")(function* (
  mode: "automatic" | "preview",
  selection?: ImportSelection,
) {
  const store = yield* ServerSettingsService;
  return yield* magpieSyncGate.withPermit(
    Effect.gen(function* () {
      const current = yield* store.getSettings;
      const imported = importedInstances(current.providerInstances as StoredInstanceMap);
      if (mode === "automatic" && imported.length === 0) return toPreview(current, null);
      const shouldDiscover =
        mode === "preview" || imported.some(({ metadata }) => metadata.autoSync);
      const discovery = shouldDiscover
        ? yield* Effect.promise(() => discoverMagpie().catch(() => null))
        : null;
      const settings = yield* store.reconcileMagpieInstances((latest) =>
        reconcileMagpieSettings(latest, discovery, selection),
      );
      return toPreview(settings, discovery);
    }),
  );
});
