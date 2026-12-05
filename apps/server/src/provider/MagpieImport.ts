import { ProviderDriverKind, ProviderInstanceId, type MagpiePreview } from "@t3tools/contracts";
import { MagpieCodexSettings, type ServerSettings } from "@t3tools/contracts/settings";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { ServerSettingsService } from "../serverSettings.ts";
import {
  discoverMagpie,
  nativeMagpieSupplierName,
  stableMagpieInstanceId,
} from "./MagpieDiscovery.ts";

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

function importedInstances(settings: ServerSettings) {
  return Object.entries(settings.providerInstances as Record<string, StoredInstance>).flatMap(
    ([id, instance]) => {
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
              metadata: { key, autoSync: true, port: 3425, state: "offline" as const, models: [] },
            },
          ]
        : [];
    },
  );
}

export function reconcileMagpieSettings(
  settings: ServerSettings,
  discovery: Discovery | null,
  selection?: ImportSelection,
): ServerSettings {
  const imported = importedInstances(settings);
  const groups = new Map(discovery?.groups.map((group) => [group.key, group]));
  const selected = new Set(selection?.keys);
  const providerInstances: Record<string, StoredInstance> = { ...settings.providerInstances };
  const removedProviderInstances = { ...settings.removedProviderInstances };
  let changed = false;
  for (const { id, instance, fields, metadata } of imported) {
    const duplicate = nativeMagpieSupplierName(metadata.key) !== undefined;
    const explicitlySelected = selected.has(metadata.key) && !duplicate;
    if (!metadata.autoSync && !explicitlySelected && !duplicate) continue;
    const group = groups.get(metadata.key);
    const next = {
      ...metadata,
      autoSync: explicitlySelected ? selection!.autoSync : metadata.autoSync,
      port: discovery?.port ?? metadata.port,
      state: duplicate ? "superseded" : !discovery ? "offline" : group ? "ready" : "empty",
      models: duplicate ? [] : discovery ? (group?.models ?? []) : metadata.models,
    } satisfies MagpieCodexSettings;
    if (JSON.stringify(metadata) !== JSON.stringify(next)) {
      providerInstances[id] = { ...instance, config: { ...fields, magpie: next } };
      changed = true;
    }
  }
  for (const group of groups.values()) {
    if (
      !selection ||
      !selected.has(group.key) ||
      nativeMagpieSupplierName(group.key) ||
      imported.some(({ metadata }) => metadata.key === group.key)
    )
      continue;
    const base = stableMagpieInstanceId(group.key);
    let id = base;
    for (let suffix = 2; Object.hasOwn(providerInstances, id); suffix += 1)
      id = `${base}-${suffix}`;
    providerInstances[id] = {
      driver: ProviderDriverKind.make("codex"),
      displayName: `${group.name}（Magpie）`,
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
  const imported = importedInstances(settings);
  const skipped = new Set(discovery?.skipped);
  for (const { metadata } of imported) {
    const duplicate = nativeMagpieSupplierName(metadata.key);
    if (duplicate) skipped.add(duplicate);
  }
  const groups: MagpiePreview["groups"][number][] = (discovery?.groups ?? []).flatMap((group) => {
    if (nativeMagpieSupplierName(group.key)) return [];
    const existing = imported.find(({ metadata }) => metadata.key === group.key);
    return [
      {
        key: group.key,
        name: group.name,
        models: group.models.map(({ id, name }) => ({ id, name })),
        imported: existing !== undefined,
        autoSync: existing?.metadata.autoSync ?? true,
      },
    ];
  });
  for (const { instance, metadata } of imported) {
    if (nativeMagpieSupplierName(metadata.key) || groups.some(({ key }) => key === metadata.key))
      continue;
    groups.push({
      key: metadata.key,
      name: instance.displayName ?? metadata.key,
      models: [],
      imported: true,
      autoSync: metadata.autoSync,
    });
  }
  return {
    status: discovery === null ? "unavailable" : "ready",
    groups,
    skipped: [...skipped].sort(),
    legacyAggregate: ["magpie", "magpie-codex"].some((id) =>
      Object.hasOwn(settings.providerInstances, id),
    ),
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
      const imported = importedInstances(current);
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
