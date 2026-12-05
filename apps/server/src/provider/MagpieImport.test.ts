import {
  DEFAULT_SERVER_SETTINGS,
  ProviderDriverKind,
  ProviderInstanceId,
} from "@t3tools/contracts";
import { MagpieCodexSettings } from "@t3tools/contracts/settings";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";
import { reconcileMagpieSettings } from "./MagpieImport.ts";

const model = (id: string) => ({ id, name: id, reasoningLevels: [], image: false, tools: false });
const codearts = { key: "codearts", name: "CodeArts", models: [model("codearts/glm")] };
const doubao = { key: "doubao", name: "Doubao", models: [model("doubao/kimi")] };
const native = { key: "chatgpt", name: "ChatGPT/Codex", models: [model("chatgpt/native")] };
const discovery = { port: 3425, groups: [codearts, doubao, native], skipped: [] };
const selection = { keys: ["codearts", "doubao", "chatgpt"], autoSync: true };
const codeartsId = ProviderInstanceId.make("magpie-codearts");
const doubaoId = ProviderInstanceId.make("magpie-doubao");
const decodeMagpieMetadata = Schema.decodeUnknownSync(
  Schema.Struct({ magpie: MagpieCodexSettings }),
);
const readMetadata = (config: unknown) => decodeMagpieMetadata(config).magpie;

describe("Magpie settings reconciliation", () => {
  it("requires explicit import, isolates models, and rejects native groups even in requested keys", () => {
    expect(reconcileMagpieSettings(DEFAULT_SERVER_SETTINGS, discovery)).toBe(
      DEFAULT_SERVER_SETTINGS,
    );
    const imported = reconcileMagpieSettings(DEFAULT_SERVER_SETTINGS, discovery, selection);
    expect(Object.keys(imported.providerInstances).sort()).toEqual([
      "magpie-codearts",
      "magpie-doubao",
    ]);
    expect(readMetadata(imported.providerInstances[codeartsId]?.config).models).toEqual(
      codearts.models,
    );
    expect(readMetadata(imported.providerInstances[doubaoId]?.config).models).toEqual(
      doubao.models,
    );
    expect(reconcileMagpieSettings(imported, discovery, selection)).toBe(imported);
  });

  it("updates and restores live catalogs while preserving edits and the legacy aggregate", () => {
    const imported = reconcileMagpieSettings(DEFAULT_SERVER_SETTINGS, discovery, selection);
    const original = imported.providerInstances[codeartsId]!;
    const legacyId = ProviderInstanceId.make("magpie");
    const legacy = { driver: ProviderDriverKind.make("codex"), displayName: "Legacy Magpie" };
    const renamed = {
      ...imported,
      providerInstances: {
        ...imported.providerInstances,
        [legacyId]: legacy,
        [codeartsId]: { ...original, displayName: "Work", accentColor: "#123456", enabled: false },
      },
    };
    const empty = reconcileMagpieSettings(renamed, { ...discovery, groups: [doubao] });
    expect(readMetadata(empty.providerInstances[codeartsId]?.config)).toMatchObject({
      state: "empty",
      models: [],
    });
    const offline = reconcileMagpieSettings(empty, null);
    expect(readMetadata(offline.providerInstances[codeartsId]?.config).state).toBe("offline");
    const changed = { ...codearts, models: [model("codearts/new"), model("codearts/newer")] };
    const recovered = reconcileMagpieSettings(offline, { ...discovery, groups: [changed] });
    const instance = recovered.providerInstances[codeartsId];
    expect(instance).toMatchObject({ displayName: "Work", accentColor: "#123456", enabled: false });
    expect(readMetadata(instance?.config)).toMatchObject({
      state: "ready",
      models: changed.models,
    });
    expect(recovered.providerInstances[legacyId]).toBe(legacy);
  });

  it("honors a removal until explicitly reimported and disables native duplicates without deleting them", () => {
    const imported = reconcileMagpieSettings(DEFAULT_SERVER_SETTINGS, discovery, selection);
    const { [codeartsId]: removed, ...remaining } = imported.providerInstances;
    const deleted = {
      ...imported,
      providerInstances: remaining,
      removedProviderInstances: { [codeartsId]: true },
    };
    expect(reconcileMagpieSettings(deleted, discovery)).toBe(deleted);
    const again = reconcileMagpieSettings(deleted, discovery, {
      keys: ["codearts"],
      autoSync: false,
    });
    expect(again.removedProviderInstances?.[codeartsId]).toBeUndefined();
    expect(readMetadata(again.providerInstances[codeartsId]?.config).autoSync).toBe(false);
    expect(reconcileMagpieSettings(again, { ...discovery, groups: [doubao] })).toBe(again);

    const duplicateId = ProviderInstanceId.make("magpie-agy-cli");
    const duplicate = {
      ...removed!,
      config: { magpie: { ...readMetadata(removed?.config), key: "agy-cli", autoSync: false } },
    };
    const superseded = reconcileMagpieSettings(
      { ...deleted, providerInstances: { ...remaining, [duplicateId]: duplicate } },
      null,
    );
    expect(readMetadata(superseded.providerInstances[duplicateId]?.config)).toMatchObject({
      state: "superseded",
      models: [],
    });
  });
});
