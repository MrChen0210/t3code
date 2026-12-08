import { ProviderDriverKind, ProviderInstanceId, type MagpiePreview } from "@t3tools/contracts";
import { MagpieCodexSettings, type ServerSettings } from "@t3tools/contracts/settings";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { ServerSettingsService } from "../serverSettings.ts";
import { discoverMagpie, stableMagpieInstanceId } from "./MagpieDiscovery.ts";
import { ServerConfig } from "../config.ts";
import * as Path from "effect/Path";
import {
  MAGPIE_AUTHORIZED_MODELS_FILE,
  readMagpieAuthorizedModels,
  restrictMagpieInstances,
} from "./MagpieAuthorization.ts";
import { magpieSplitDisplayName, magpieSupplierBaseName } from "./magpieAggregates.ts";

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
  authorizedModels: ReadonlySet<string>,
  selection?: ImportSelection,
): ServerSettings {
  settings = restrictMagpieInstances(settings, authorizedModels);
  discovery = authorizedDiscovery(discovery, authorizedModels);
  const groups = new Map(discovery?.groups.map((group) => [group.key, group]));
  const selected = new Set(selection?.keys);
  const providerInstances: StoredInstanceMap = { ...settings.providerInstances };
  const removedProviderInstances = { ...settings.removedProviderInstances };
  let changed = false;

  const imported = importedInstances(providerInstances);
  for (const { id, instance, fields, metadata } of imported) {
    const group = groups.get(metadata.key);
    const explicitlySelected = selected.has(metadata.key);
    if (!metadata.autoSync && !explicitlySelected) continue;
    const next = {
      ...metadata,
      autoSync: explicitlySelected ? selection!.autoSync : metadata.autoSync,
      port: discovery?.port ?? metadata.port,
      state: (!discovery ? "offline" : group ? "ready" : "empty") as "ready" | "offline" | "empty",
      models: group?.models ?? metadata.models,
    } as Record<string, unknown>;
    if (JSON.stringify(metadata) !== JSON.stringify(next)) {
      providerInstances[id] = { ...instance, config: { ...fields, magpie: next } };
      changed = true;
    }
  }

  // Only an explicit import can add a grant as a separate provider.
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

function authorizedDiscovery(discovery: Discovery | null, authorizedModels: ReadonlySet<string>) {
  if (discovery === null) return null;
  return {
    ...discovery,
    groups: discovery.groups.flatMap((group) => {
      const models = group.models.filter(({ id }) => authorizedModels.has(id));
      return models.length === 0 ? [] : [{ ...group, models }];
    }),
  };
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
  const { stateDir } = yield* ServerConfig;
  const path = yield* Path.Path;
  const authorizationPath = path.join(stateDir, MAGPIE_AUTHORIZED_MODELS_FILE);
  return yield* magpieSyncGate.withPermit(
    Effect.gen(function* () {
      const current = yield* store.getSettings;
      const imported = importedInstances(current.providerInstances as StoredInstanceMap);
      const shouldDiscover =
        mode === "preview" || imported.some(({ metadata }) => metadata.autoSync);
      const discovery = shouldDiscover
        ? yield* Effect.promise(() => discoverMagpie().catch(() => null))
        : null;
      const authorizedModels = yield* Effect.promise(() =>
        readMagpieAuthorizedModels(authorizationPath),
      );
      const settings = yield* store.reconcileMagpieInstances((latest) =>
        reconcileMagpieSettings(latest, discovery, authorizedModels, selection),
      );
      return toPreview(settings, authorizedDiscovery(discovery, authorizedModels));
    }),
  );
});
