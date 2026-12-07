/**
 * Icon identity for providers and models, separate from the execution carrier: a Magpie
 * upstream (e.g. `magpie-codearts`) keeps its own logo and a model keeps its family logo, both
 * resolved from stable structured fields — never from a user-renamable display name.
 */

export type ProviderIconBrand =
  | "codearts"
  | "doubao"
  | "gemini"
  | "awsquick"
  | "openai"
  | "claude"
  | "antigravity"
  | "openrouter"
  | "ollama"
  | "cursor"
  | "kiro"
  | "pi"
  | "muse"
  | "fx"
  | "grok"
  | "acp"
  | "openai-compatible"
  | "unknown";

export type ModelFamilyBrand =
  | "glm"
  | "deepseek"
  | "kimi"
  | "qwen"
  | "mimo"
  | "minimax"
  | "stepfun"
  | "doubao"
  | "gemini"
  | "claude"
  | "gpt"
  | "grok"
  | "llama"
  | "mistral";

export type IconBrand = ProviderIconBrand | ModelFamilyBrand;

/** Lowercased, NFKC, with everything but letters and digits removed (for supplier matching). */
const supplierSlug = (value: string): string =>
  value
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "");

const MAGPIE_SUPPLIER_BRANDS: Readonly<Record<string, ProviderIconBrand>> = {
  codearts: "codearts",
  codeart: "codearts",
  huawei: "codearts",
  doubao: "doubao",
  doubaowork: "doubao",
  doubaoseed: "doubao",
  gemini: "gemini",
  geminiweb: "gemini",
  awsquick: "awsquick",
  amazonquick: "awsquick",
  // Magpie also re-serves these upstreams; each keeps its own logo instead of the Codex carrier.
  codex: "openai",
  chatgpt: "openai",
  grok: "grok",
  xai: "grok",
  openai: "openai",
  claude: "claude",
  claudeagent: "claude",
  anthropic: "claude",
  antigravity: "antigravity",
  agy: "antigravity",
  agycli: "antigravity",
};

const DRIVER_BRANDS: Readonly<Record<string, ProviderIconBrand>> = {
  codex: "openai",
  openai: "openai",
  claudeagent: "claude",
  anthropic: "claude",
  antigravity: "antigravity",
  openrouter: "openrouter",
  ollama: "ollama",
  cursor: "cursor",
  kiro: "kiro",
  pi: "pi",
  muse: "muse",
  fx: "fx",
  grok: "grok",
  xai: "grok",
  acpregistry: "acp",
  openaicompatible: "openai-compatible",
};

/** The upstream supplier a Magpie group key names, if we recognise it. */
export function magpieSupplierBrand(key: string | null | undefined): ProviderIconBrand | undefined {
  if (!key) return undefined;
  const slug = supplierSlug(key);
  if (Object.hasOwn(MAGPIE_SUPPLIER_BRANDS, slug)) return MAGPIE_SUPPLIER_BRANDS[slug];
  // Suffixed variants ("codearts-cli", "doubao-work", …) keep the same supplier brand.
  if (slug.startsWith("codearts")) return "codearts";
  if (slug.startsWith("doubao")) return "doubao";
  if (slug.startsWith("gemini")) return "gemini";
  if (slug.startsWith("awsquick") || slug.startsWith("amazonquick")) return "awsquick";
  return undefined;
}

/** Strip the `magpie-` prefix and any `-<12hex>` collision suffix from a stable instance id. */
function magpieSlugFromInstanceId(instanceId: string): string | null {
  if (!/^magpie-/.test(instanceId) && instanceId !== "magpie") return null;
  return instanceId
    .replace(/^magpie-?/, "")
    .replace(/-[0-9a-f]{12}$/u, "")
    .trim();
}

export function isMagpieIconIdentity(input: {
  readonly instanceId?: string | null | undefined;
  readonly magpieKey?: string | null | undefined;
}): boolean {
  return (
    input.magpieKey != null || magpieSlugFromInstanceId(input.instanceId?.trim() ?? "") !== null
  );
}

/* Phase one keeps the existing native ChatGPT/Codex icon presentation. */
export function preserveNativeGptIconPresentation(input: {
  readonly driver: string | null | undefined;
  readonly instanceId?: string | null | undefined;
  readonly magpieKey?: string | null | undefined;
}): boolean {
  return input.driver === "codex" && !isMagpieIconIdentity(input);
}

export function originalMagpieIconDriver(brand: IconBrand) {
  switch (brand) {
    case "openai":
    case "gpt":
      return "codex";
    case "claude":
      return "claudeAgent";
    case "antigravity":
      return "antigravity";
    case "grok":
      return "xai";
  }
  return undefined;
}

/**
 * Resolve the provider's own icon brand. A Magpie-imported instance is identified by its
 * supplier key (`config.magpie.key`) or its stable `magpie-<slug>` instance id, so it keeps the
 * upstream logo across renames, auto-sync and restarts — before falling back to the carrier.
 */
export function resolveProviderBrand(input: {
  readonly driver: string;
  readonly instanceId?: string | null | undefined;
  readonly magpieKey?: string | null | undefined;
}): ProviderIconBrand {
  if (input.magpieKey != null) return magpieSupplierBrand(input.magpieKey) ?? "unknown";

  const slug = magpieSlugFromInstanceId(input.instanceId?.trim() ?? "");
  if (slug !== null) return magpieSupplierBrand(slug) ?? "unknown";

  const driver = supplierSlug(input.driver);
  return Object.hasOwn(DRIVER_BRANDS, driver) ? (DRIVER_BRANDS[driver] ?? "unknown") : "unknown";
}

const MODEL_FAMILY_RULES: ReadonlyArray<readonly [ModelFamilyBrand, RegExp]> = [
  ["glm", /(^|[^a-z])glm|chatglm|zhipu/iu],
  ["deepseek", /deepseek/iu],
  ["kimi", /kimi|moonshot/iu],
  ["qwen", /qwen|tongyi|qwq/iu],
  ["mimo", /(^|[^a-z])mimo/iu],
  ["minimax", /minimax/iu],
  ["stepfun", /stepfun|(^|[^a-z])step[-_]?\d/iu],
  ["doubao", /doubao|豆包|seed[-_]?oss|doubaoseed/iu],
  ["gemini", /gemini/iu],
  ["claude", /claude|sonnet|opus|haiku/iu],
  ["grok", /grok/iu],
  ["gpt", /gpt|chatgpt|(^|[^a-z])o[134](?![0-9])|codex/iu],
  ["llama", /llama/iu],
  ["mistral", /mistral|mixtral/iu],
];

/** Match the model id without the supplier namespace or the editable label. */
export function resolveModelFamily(input: {
  readonly slug?: string | null | undefined;
}): ModelFamilyBrand | undefined {
  const id = input.slug?.trim();
  if (!id) return undefined;
  if (/^doubao\/(?:pro$|seed[-_])/iu.test(id)) {
    return "doubao";
  }
  const model = id.slice(id.lastIndexOf("/") + 1);
  for (const [brand, pattern] of MODEL_FAMILY_RULES) {
    if (pattern.test(model)) return brand;
  }
  return undefined;
}

/** Resolve Magpie model rows by family and provider rows by supplier. */
export function resolveIconBrand(input: {
  readonly driver: string;
  readonly instanceId?: string | null | undefined;
  readonly magpieKey?: string | null | undefined;
  readonly modelSlug?: string | null | undefined;
}): IconBrand {
  if (isMagpieIconIdentity(input) && input.modelSlug?.trim()) {
    return resolveModelFamily({ slug: input.modelSlug }) ?? "unknown";
  }
  return resolveProviderBrand(input);
}
