import { describe, expect, it } from "vite-plus/test";

import {
  magpieSupplierBrand,
  preserveNativeGptIconPresentation,
  resolveIconBrand,
  resolveModelFamily,
  resolveProviderBrand,
} from "./provider-brand.ts";

describe("resolveProviderBrand", () => {
  it("uses the upstream supplier for a Magpie CodeArts instance, never the Codex carrier", () => {
    expect(resolveProviderBrand({ driver: "codex", instanceId: "magpie-codearts" })).toBe(
      "codearts",
    );
    // Also when read from the stored Magpie key instead of the id.
    expect(resolveProviderBrand({ driver: "codex", instanceId: "x", magpieKey: "codearts" })).toBe(
      "codearts",
    );
  });

  it("uses the Doubao icon for a Magpie 豆包工作 instance", () => {
    expect(resolveProviderBrand({ driver: "codex", instanceId: "magpie-doubao" })).toBe("doubao");
    expect(
      resolveProviderBrand({ driver: "codex", instanceId: "magpie-doubao", magpieKey: "doubao" }),
    ).toBe("doubao");
  });

  it("keeps ChatGPT/Codex and Antigravity on their own icons", () => {
    expect(resolveProviderBrand({ driver: "codex", instanceId: "codex" })).toBe("openai");
    expect(resolveProviderBrand({ driver: "antigravity", instanceId: "antigravity" })).toBe(
      "antigravity",
    );
  });

  it("survives a rename, an auto-sync id with a hash suffix, and the legacy aggregate", () => {
    // A user rename changes neither the instance id nor the magpie key, so the brand holds.
    expect(resolveProviderBrand({ driver: "codex", instanceId: "magpie-codearts" })).toBe(
      "codearts",
    );
    expect(
      resolveProviderBrand({ driver: "codex", instanceId: "magpie-codearts-1a2b3c4d5e6f" }),
    ).toBe("codearts");
    // A colliding long supplier id keeps the slug before its hash.
    expect(
      resolveProviderBrand({ driver: "codex", instanceId: "magpie-codearts-cli-0123456789ab" }),
    ).toBe("codearts");
    // An unknown Magpie supplier is never demoted to the Codex carrier icon.
    expect(resolveProviderBrand({ driver: "codex", instanceId: "magpie-some-new-vendor" })).toBe(
      "unknown",
    );
  });

  it.each([
    { instanceId: "magpie" },
    { instanceId: "codex", magpieKey: "new-supplier" },
    { magpieKey: "constructor" },
  ])("uses a neutral icon for an unnamed or unknown Magpie supplier", (identity) => {
    expect(resolveProviderBrand({ driver: "codex", ...identity })).toBe("unknown");
  });

  it("recognises the documented Magpie supplier aliases", () => {
    expect(magpieSupplierBrand("CodeArts")).toBe("codearts");
    expect(magpieSupplierBrand("doubao-work")).toBe("doubao");
    expect(magpieSupplierBrand("gemini-web")).toBe("gemini");
    expect(magpieSupplierBrand("aws-quick")).toBe("awsquick");
    expect(magpieSupplierBrand("nope")).toBeUndefined();
  });
});

describe("resolveModelFamily", () => {
  it.each([
    ["glm-4.6", "glm"],
    ["zhipu/chatglm", "glm"],
    ["deepseek-v3", "deepseek"],
    ["kimi-k2", "kimi"],
    ["moonshot-v1", "kimi"],
    ["qwen-max", "qwen"],
    ["qwq-32b", "qwen"],
    ["mimo-7b", "mimo"],
    ["minimax-m4", "minimax"],
    ["step-5", "stepfun"],
    ["doubao-pro", "doubao"],
    ["豆包 2.1 Pro", "doubao"],
    ["gemini-2.5-pro", "gemini"],
    ["claude-sonnet-4", "claude"],
    ["gpt-5", "gpt"],
    ["doubao/pro", "doubao"],
    ["doubao/seed-lite-7b", "doubao"],
    ["doubao/kimi-k3", "kimi"],
    ["agy-cli/claude-opus-5-5", "claude"],
    ["gpt-5-codex", "gpt"],
    ["o3-mini", "gpt"],
    ["grok-4", "grok"],
  ] as const)("maps %s to the %s family", (slug, family) => {
    expect(resolveModelFamily({ slug })).toBe(family);
  });

  it("returns undefined for an unrecognised model", () => {
    expect(resolveModelFamily({ slug: "totally-unknown-model" })).toBeUndefined();
    expect(resolveModelFamily({ slug: "doubao/auto" })).toBeUndefined();
    expect(resolveModelFamily({ slug: "codex/new-family" })).toBeUndefined();
  });
});

describe("resolveIconBrand", () => {
  it("prefers the model family icon inside a provider", () => {
    // A CodeArts instance whose model is GLM shows the GLM family, not CodeArts or Codex.
    expect(
      resolveIconBrand({ driver: "codex", instanceId: "magpie-codearts", modelSlug: "glm-4.6" }),
    ).toBe("glm");
    expect(
      resolveIconBrand({ driver: "codex", instanceId: "magpie-doubao", modelSlug: "kimi-k2" }),
    ).toBe("kimi");
  });

  it("uses a neutral unknown brand for an unrecognised model, never the provider or carrier", () => {
    expect(
      resolveIconBrand({
        driver: "codex",
        instanceId: "magpie-codearts",
        modelSlug: "brand-new-unknown",
      }),
    ).toBe("unknown");
    expect(
      resolveIconBrand({ driver: "codex", instanceId: "magpie-doubao", modelSlug: "mystery" }),
    ).toBe("unknown");
    expect(
      resolveIconBrand({ driver: "codex", instanceId: "codex", modelSlug: "mystery-native" }),
    ).toBe("openai");
  });

  it("uses the provider brand for a provider header (no model)", () => {
    expect(resolveIconBrand({ driver: "codex", instanceId: "magpie-codearts" })).toBe("codearts");
    expect(resolveIconBrand({ driver: "codex", instanceId: "codex" })).toBe("openai");
  });
});

it.each([
  [{ driver: "codex" }, true],
  [{ driver: "codex", instanceId: "codex_local" }, true],
  [{ driver: "codex", instanceId: "magpie-codex" }, false],
  [{ driver: "codex", instanceId: "magpie" }, false],
  [{ driver: "codex", magpieKey: "codex" }, false],
  [{ driver: "claudeAgent" }, false],
  [{ driver: "openaiCompatible" }, false],
] as const)("preserves the old icon only for native GPT in phase one: %j", (identity, expected) => {
  expect(preserveNativeGptIconPresentation(identity)).toBe(expected);
});
