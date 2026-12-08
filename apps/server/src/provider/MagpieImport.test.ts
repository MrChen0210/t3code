import {
  DEFAULT_SERVER_SETTINGS,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerSettings,
} from "@t3tools/contracts";
import { MagpieCodexSettings } from "@t3tools/contracts/settings";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";
import { reconcileMagpieSettings } from "./MagpieImport.ts";
import { restrictMagpieInstances } from "./MagpieAuthorization.ts";

const model = (id: string) => ({ id, name: id, reasoningLevels: [], image: false, tools: false });
const codearts = { key: "codearts", name: "CodeArts", models: [model("codearts/glm")] };
const doubao = { key: "doubao", name: "豆包工作", models: [model("doubao/kimi")] };
// Magpie re-serves these upstreams even though T3 also has native Codex / Antigravity providers.
const codex = { key: "codex", name: "Codex", models: [model("codex/gpt-6.2-sol")] };
const antigravity = { key: "antigravity", name: "Antigravity", models: [model("agy-cli/gemini")] };
const discoveryAll = { port: 3425, groups: [codearts, doubao, codex, antigravity], skipped: [] };
const granted = (...groups: ReadonlyArray<typeof codearts>) =>
  new Set(groups.flatMap(({ models }) => models.map(({ id }) => id)));
const allGranted = granted(codearts, doubao, codex, antigravity);
const twoGranted = granted(codearts, doubao);
function sync(
  settings: ServerSettings,
  discovery: Parameters<typeof reconcileMagpieSettings>[1],
  selection?: Parameters<typeof reconcileMagpieSettings>[3],
) {
  return reconcileMagpieSettings(settings, discovery, allGranted, selection);
}

const codeartsId = ProviderInstanceId.make("magpie-codearts");
const codexId = ProviderInstanceId.make("magpie-codex");
const antigravityId = ProviderInstanceId.make("magpie-antigravity");

const decodeMagpieMetadata = Schema.decodeUnknownSync(
  Schema.Struct({ magpie: MagpieCodexSettings }),
);
const readMetadata = (config: unknown) => decodeMagpieMetadata(config).magpie;

const split = (key: string, name: string, models: ReturnType<typeof model>[]) => ({
  driver: ProviderDriverKind.make("codex"),
  displayName: `${name}（Magpie）`,
  enabled: true,
  config: { magpie: { key, port: 3425, state: "ready", autoSync: true, models } },
});

// The old combined providers: a Claude-Agent aggregate and a Codex aggregate that reached Magpie
// only through launchArgs, with no split `config.magpie` metadata.
const claudeAggregate = {
  driver: ProviderDriverKind.make("claudeAgent"),
  displayName: "magpie",
  enabled: true,
  config: {
    launchArgs: `--settings '{"env":{"ANTHROPIC_BASE_URL":"http://127.0.0.1:3425"}}'`,
    customModels: [{ name: "GLM", slug: "codearts/glm" }],
  },
};
const codexAggregate = {
  driver: ProviderDriverKind.make("codex"),
  displayName: "magpie · Codex",
  enabled: true,
  config: {
    launchArgs: `-c "model_providers.magpie.base_url=\\"http://127.0.0.1:3425/v1\\""`,
  },
};

const withInstances = (instances: Record<string, unknown>): ServerSettings =>
  ({
    ...DEFAULT_SERVER_SETTINGS,
    providerInstances: instances as ServerSettings["providerInstances"],
  }) as ServerSettings;

describe("Magpie settings reconciliation", () => {
  it("requires explicit import and keeps every supplier independent, even native ones", () => {
    expect(sync(DEFAULT_SERVER_SETTINGS, discoveryAll)).toBe(DEFAULT_SERVER_SETTINGS);
    const imported = sync(withInstances({ codex: { driver: "codex" } }), discoveryAll, {
      keys: ["codearts", "doubao", "codex", "antigravity"],
      autoSync: true,
    });
    // The native `codex` default stays, and Magpie Codex/Antigravity appear beside it.
    expect(imported.providerInstances[ProviderInstanceId.make("codex")]).toBeDefined();
    expect(Object.keys(imported.providerInstances).sort()).toEqual([
      "codex",
      "magpie-antigravity",
      "magpie-codearts",
      "magpie-codex",
      "magpie-doubao",
    ]);
    expect(imported.providerInstances[codexId]).toMatchObject({ displayName: "Codex（Magpie）" });
    expect(imported.providerInstances[antigravityId]).toMatchObject({
      displayName: "Antigravity（Magpie）",
    });
    expect(readMetadata(imported.providerInstances[codexId]?.config)).toMatchObject({
      key: "codex",
      state: "ready",
      models: codex.models,
    });
    expect(readMetadata(imported.providerInstances[antigravityId]?.config)).toMatchObject({
      key: "antigravity",
      models: antigravity.models,
    });
  });

  it("updates live catalogs while preserving edits, and only adds groups that were selected", () => {
    const imported = sync(DEFAULT_SERVER_SETTINGS, discoveryAll, {
      keys: ["codearts"],
      autoSync: true,
    });
    const original = imported.providerInstances[codeartsId]!;
    const renamed = {
      ...imported,
      providerInstances: {
        ...imported.providerInstances,
        [codeartsId]: { ...original, displayName: "Work", accentColor: "#123456", enabled: false },
      },
    };
    const empty = sync(renamed, { ...discoveryAll, groups: [doubao] });
    expect(readMetadata(empty.providerInstances[codeartsId]?.config)).toMatchObject({
      state: "empty",
      models: codearts.models,
    });
    const offline = sync(empty, null);
    expect(readMetadata(offline.providerInstances[codeartsId]?.config).state).toBe("offline");
    const changed = { ...codearts, models: [model("codearts/new"), model("codearts/newer")] };
    const recovered = reconcileMagpieSettings(
      offline,
      { ...discoveryAll, groups: [changed] },
      granted(codearts, changed, doubao),
    );
    const instance = recovered.providerInstances[codeartsId];
    expect(instance).toMatchObject({ displayName: "Work", accentColor: "#123456", enabled: false });
    expect(readMetadata(instance?.config)).toMatchObject({
      state: "ready",
      models: changed.models,
    });
    // Auto-sync never injects a group the user did not import.
    expect(recovered.providerInstances[antigravityId]).toBeUndefined();
  });

  it("drops legacy carriers before registration or after an external rewrite", () => {
    const fixture = withInstances({
      magpie: claudeAggregate,
      "magpie-codex": {
        ...codexAggregate,
        config: { launchArgs: String.raw`-c "model_provider=\"magpie\""` },
      },
      "magpie-codearts": split("codearts", "CodeArts", codearts.models),
      "magpie-doubao": split("doubao", "Doubao", doubao.models),
      codex: { driver: "codex", config: { launchArgs: "" } },
      antigravity: { driver: "antigravity", config: {} },
    });
    const cleaned = restrictMagpieInstances(fixture, twoGranted);
    expect(Object.keys(cleaned.providerInstances).sort()).toEqual([
      "antigravity",
      "codex",
      "magpie-codearts",
      "magpie-doubao",
    ]);
    expect(reconcileMagpieSettings(fixture, discoveryAll, twoGranted)).toEqual(cleaned);
    expect(reconcileMagpieSettings(fixture, discoveryAll, allGranted)).toEqual(cleaned);
  });

  it("drops the migrated offline Codex carrier even when Codex is granted", () => {
    const stale = withInstances({
      "magpie-codex": {
        driver: ProviderDriverKind.make("codex"),
        displayName: "Codex?Magpie?",
        enabled: true,
        config: {
          launchArgs: String.raw`-c "model_provider=\"magpie\"" -c "model_providers.magpie.base_url=\"http://127.0.0.1:3425/v1\""`,
          magpie: {
            key: "codex",
            port: 3425,
            state: "offline",
            autoSync: true,
            models: [],
            legacyAggregate: true,
          },
        },
      },
      "magpie-codearts": split("codearts", "CodeArts", codearts.models),
    });
    expect(
      Object.keys(
        reconcileMagpieSettings(stale, discoveryAll, allGranted).providerInstances,
      ).sort(),
    ).toEqual(["magpie-codearts"]);
  });

  it("keeps an authorized supplier while discarding stale cached model ids", () => {
    const cached = split("codearts", "Work", [model("codearts/old")]);
    const cleaned = reconcileMagpieSettings(
      withInstances({ [codeartsId]: cached }),
      null,
      new Set(["codearts/new"]),
    );
    expect(cleaned.providerInstances[codeartsId]).toBeDefined();
    expect(readMetadata(cleaned.providerInstances[codeartsId]?.config).models).toEqual([]);
  });

  it("does not restore a manually removed split from rewritten settings", () => {
    const stored = withInstances({ "magpie-codex": split("codex", "Codex", codex.models) });
    const settings = { ...stored, removedProviderInstances: { [codexId]: true } };
    expect(sync(settings, discoveryAll).providerInstances[codexId]).toBeUndefined();
  });

  it("enforces model revocation even for a manually synced, disabled instance", () => {
    const second = model("codearts/second");
    const group = { ...codearts, models: [...codearts.models, second] };
    const instance = split("codearts", "Work", group.models);
    const settings = withInstances({
      [codeartsId]: {
        ...instance,
        enabled: false,
        config: { magpie: { ...instance.config.magpie, autoSync: false } },
      },
    });
    const partial = reconcileMagpieSettings(settings, null, granted(codearts));
    expect(partial.providerInstances[codeartsId]?.enabled).toBe(false);
    expect(readMetadata(partial.providerInstances[codeartsId]?.config).models).toEqual(
      codearts.models,
    );
    expect(
      reconcileMagpieSettings(partial, discoveryAll, new Set()).providerInstances[codeartsId],
    ).toBeUndefined();
  });

  it("honors a removal until explicitly reimported", () => {
    const imported = sync(DEFAULT_SERVER_SETTINGS, discoveryAll, {
      keys: ["codearts", "doubao"],
      autoSync: true,
    });
    const { [codeartsId]: _removed, ...remaining } = imported.providerInstances;
    const deleted = {
      ...imported,
      providerInstances: remaining,
      removedProviderInstances: { [codeartsId]: true },
    };
    // Automatic sync must not revive a provider the user deleted.
    expect(sync(deleted as ServerSettings, discoveryAll)).toBe(deleted);
    const again = sync(deleted as ServerSettings, discoveryAll, {
      keys: ["codearts"],
      autoSync: false,
    });
    expect(again.removedProviderInstances?.[codeartsId]).toBeUndefined();
    expect(readMetadata(again.providerInstances[codeartsId]?.config).autoSync).toBe(false);
  });
});
