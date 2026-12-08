import type { ProviderInstanceConfig, ServerSettings } from "@t3tools/contracts";
// @effect-diagnostics-next-line nodeBuiltinImport:off - a bounded read of Magpie's generated model catalog.
import * as NodeFSP from "node:fs/promises";
import { legacyMagpieAggregateKind } from "./magpieAggregates.ts";

export const MAGPIE_AUTHORIZED_MODELS_FILE = "magpie-codex-models.json";
const MAX_CATALOG_BYTES = 2 * 1024 * 1024;

export async function readMagpieAuthorizedModels(path: string): Promise<ReadonlySet<string>> {
  try {
    const file = await NodeFSP.open(path, "r");
    try {
      const buffer = Buffer.alloc(MAX_CATALOG_BYTES + 1);
      const { bytesRead } = await file.read(buffer);
      if (bytesRead > MAX_CATALOG_BYTES) return new Set();
      const payload: { models?: unknown } | null = JSON.parse(
        buffer.toString("utf8", 0, bytesRead),
      );
      if (!Array.isArray(payload?.models)) return new Set();
      return new Set(
        payload.models.flatMap((model: { slug?: unknown } | null) =>
          typeof model?.slug === "string" ? [model.slug] : [],
        ),
      );
    } finally {
      await file.close();
    }
  } catch {
    // The public gateway catalog is not evidence of a grant for this client.
    return new Set();
  }
}

function hasAuthorizedModelForSupplier(
  key: string,
  authorizedModels: ReadonlySet<string>,
): boolean {
  const supplier = key.trim().toLowerCase();
  if (!supplier) return false;
  const prefixes = supplier === "antigravity" ? ["antigravity/", "agy-cli/"] : [supplier + "/"];
  for (const model of authorizedModels) {
    const id = model.toLowerCase();
    if (prefixes.some((prefix) => id.startsWith(prefix))) return true;
  }
  return false;
}

export function restrictMagpieInstances(
  settings: ServerSettings,
  authorizedModels: ReadonlySet<string>,
): ServerSettings {
  const providerInstances = { ...settings.providerInstances };
  let changed = false;
  for (const [id, instance] of Object.entries(settings.providerInstances) as Array<
    [keyof ServerSettings["providerInstances"], ProviderInstanceConfig]
  >) {
    if (legacyMagpieAggregateKind(instance, id)) {
      delete providerInstances[id];
      changed = true;
      continue;
    }
    if (instance.driver !== "codex") continue;
    const config = instance.config as {
      magpie?: {
        key?: string;
        legacyAggregate?: boolean;
        models?: ReadonlyArray<{ id?: string }>;
      };
    } | null;
    const magpie = config?.magpie;
    if (magpie == null) continue;
    const cached = Array.isArray(magpie.models) ? magpie.models : [];
    const models = cached.filter(
      (model) => model?.id !== undefined && authorizedModels.has(model.id),
    );
    const key = typeof magpie.key === "string" ? magpie.key : undefined;
    if (
      settings.removedProviderInstances[id] ||
      magpie.legacyAggregate ||
      key === undefined ||
      !hasAuthorizedModelForSupplier(key, authorizedModels)
    ) {
      delete providerInstances[id];
      changed = true;
    } else if (models.length !== cached.length) {
      providerInstances[id] = { ...instance, config: { ...config, magpie: { ...magpie, models } } };
      changed = true;
    }
  }
  return changed ? { ...settings, providerInstances } : settings;
}
