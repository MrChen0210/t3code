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
  const exact = MAGPIE_SUPPLIER_BRANDS[slug];
  if (exact) return exact;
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
  const fromKey = magpieSupplierBrand(input.magpieKey);
  if (fromKey) return fromKey;

  const instanceId = input.instanceId?.trim() ?? "";
  if (instanceId) {
    const slug = magpieSlugFromInstanceId(instanceId);
    if (slug) {
      const fromSlug = magpieSupplierBrand(slug);
      if (fromSlug) return fromSlug;
      // A Magpie instance we cannot name is still a carrier-agnostic upstream, not Codex.
      if (slug.length > 0) return "unknown";
    }
  }

  return DRIVER_BRANDS[supplierSlug(input.driver)] ?? "unknown";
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

/** The model family a model id/name/owner names, if we can recognise it. */
export function resolveModelFamily(input: {
  readonly slug?: string | null | undefined;
  readonly name?: string | null | undefined;
  readonly ownedBy?: string | null | undefined;
}): ModelFamilyBrand | undefined {
  const haystack = [input.slug, input.name]
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
    .join(" ");
  if (!haystack) return undefined;
  for (const [brand, pattern] of MODEL_FAMILY_RULES) {
    if (pattern.test(haystack)) return brand;
  }
  return undefined;
}

/**
 * The brand an icon should show: the model family when a model is named and recognised,
 * otherwise the upstream provider. Passing `modelSlug` for a provider header (no model) keeps
 * the provider brand.
 */
export function resolveIconBrand(input: {
  readonly driver: string;
  readonly instanceId?: string | null | undefined;
  readonly magpieKey?: string | null | undefined;
  readonly modelSlug?: string | null | undefined;
  readonly modelName?: string | null | undefined;
  readonly ownedBy?: string | null | undefined;
}): IconBrand {
  if (input.modelSlug !== undefined && input.modelSlug !== null && input.modelSlug.length > 0) {
    // A model row is a model first: unknown families stay neutral instead of borrowing the
    // provider (or the Codex carrier) icon.
    return (
      resolveModelFamily({
        slug: input.modelSlug,
        name: input.modelName,
        ownedBy: input.ownedBy,
      }) ?? "unknown"
    );
  }
  return resolveProviderBrand(input);
}
