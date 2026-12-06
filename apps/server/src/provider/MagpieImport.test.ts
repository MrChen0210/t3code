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

const model = (id: string) => ({ id, name: id, reasoningLevels: [], image: false, tools: false });
const codearts = { key: "codearts", name: "CodeArts", models: [model("codearts/glm")] };
const doubao = { key: "doubao", name: "豆包工作", models: [model("doubao/kimi")] };
// Magpie re-serves these upstreams even though T3 also has native Codex / Antigravity providers.
const codex = { key: "codex", name: "Codex", models: [model("codex/gpt-6.2-sol")] };
const antigravity = { key: "antigravity", name: "Antigravity", models: [model("agy-cli/gemini")] };
const discoveryAll = { port: 3425, groups: [codearts, doubao, codex, antigravity], skipped: [] };
const discoveryNoCodex = { port: 3425, groups: [codearts, doubao], skipped: [] };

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
    expect(reconcileMagpieSettings(DEFAULT_SERVER_SETTINGS, discoveryAll)).toBe(
      DEFAULT_SERVER_SETTINGS,
    );
    const imported = reconcileMagpieSettings(
      withInstances({ codex: { driver: "codex" } }),
      discoveryAll,
      {
        keys: ["codearts", "doubao", "codex", "antigravity"],
        autoSync: true,
      },
    );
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
    const imported = reconcileMagpieSettings(DEFAULT_SERVER_SETTINGS, discoveryAll, {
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
    const empty = reconcileMagpieSettings(renamed, { ...discoveryAll, groups: [doubao] });
    expect(readMetadata(empty.providerInstances[codeartsId]?.config)).toMatchObject({
      state: "empty",
      models: [],
    });
    const offline = reconcileMagpieSettings(empty, null);
    expect(readMetadata(offline.providerInstances[codeartsId]?.config).state).toBe("offline");
    const changed = { ...codearts, models: [model("codearts/new"), model("codearts/newer")] };
    const recovered = reconcileMagpieSettings(offline, { ...discoveryAll, groups: [changed] });
    const instance = recovered.providerInstances[codeartsId];
    expect(instance).toMatchObject({ displayName: "Work", accentColor: "#123456", enabled: false });
    expect(readMetadata(instance?.config)).toMatchObject({
      state: "ready",
      models: changed.models,
    });
    // Auto-sync never injects a group the user did not import.
    expect(recovered.providerInstances[antigravityId]).toBeUndefined();
  });

  it("migrates the legacy aggregates: drops the Claude one and turns magpie-codex into a split", () => {
    const fixture = withInstances({
      magpie: claudeAggregate,
      "magpie-codex": codexAggregate,
      "magpie-codearts": split("codearts", "CodeArts", codearts.models),
      "magpie-doubao": split("doubao", "豆包工作", doubao.models),
    });
    const migrated = reconcileMagpieSettings(fixture, discoveryAll);
    expect(Object.keys(migrated.providerInstances).sort()).toEqual([
      "magpie-codearts",
      "magpie-codex",
      "magpie-doubao",
    ]);
    const codexInstance = migrated.providerInstances[codexId];
    expect(codexInstance?.displayName).toBe("Codex（Magpie）");
    expect(readMetadata(codexInstance?.config)).toMatchObject({
      key: "codex",
      state: "ready",
      models: codex.models,
    });
    expect(readMetadata(codexInstance?.config).legacyAggregate).toBeUndefined();
  });

  it("deletes a migrated magpie-codex when Magpie no longer offers Codex", () => {
    const fixture = withInstances({
      magpie: claudeAggregate,
      "magpie-codex": codexAggregate,
      "magpie-codearts": split("codearts", "CodeArts", codearts.models),
      "magpie-doubao": split("doubao", "豆包工作", doubao.models),
    });
    const migrated = reconcileMagpieSettings(fixture, discoveryNoCodex);
    expect(Object.keys(migrated.providerInstances).sort()).toEqual([
      "magpie-codearts",
      "magpie-doubao",
    ]);
  });

  it("ignores an aggregate an external Magpie program writes back after cleanup", () => {
    const clean = reconcileMagpieSettings(
      withInstances({
        "magpie-codearts": split("codearts", "CodeArts", codearts.models),
        "magpie-doubao": split("doubao", "豆包工作", doubao.models),
      }),
      discoveryNoCodex,
    );
    const rewritten = withInstances({
      ...clean.providerInstances,
      magpie: claudeAggregate,
      "magpie-codex": codexAggregate,
    });
    const again = reconcileMagpieSettings(rewritten, discoveryNoCodex);
    expect(Object.keys(again.providerInstances).sort()).toEqual([
      "magpie-codearts",
      "magpie-doubao",
    ]);
  });

  it("honors a removal until explicitly reimported", () => {
    const imported = reconcileMagpieSettings(DEFAULT_SERVER_SETTINGS, discoveryAll, {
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
    expect(reconcileMagpieSettings(deleted as ServerSettings, discoveryAll)).toBe(deleted);
    const again = reconcileMagpieSettings(deleted as ServerSettings, discoveryAll, {
      keys: ["codearts"],
      autoSync: false,
    });
    expect(again.removedProviderInstances?.[codeartsId]).toBeUndefined();
    expect(readMetadata(again.providerInstances[codeartsId]?.config).autoSync).toBe(false);
  });
});
