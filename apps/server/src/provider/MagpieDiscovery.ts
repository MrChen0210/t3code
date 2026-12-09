// @effect-diagnostics-next-line nodeBuiltinImport:off - loopback discovery needs a raw, non-proxied HTTP client.
import * as NodeCrypto from "node:crypto";
// @effect-diagnostics-next-line nodeBuiltinImport:off - reads only Magpie's gateway port with a byte limit.
import * as NodeFSP from "node:fs/promises";
// @effect-diagnostics-next-line nodeBuiltinImport:off - an ephemeral loopback probe must bypass global agents.
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
// @effect-diagnostics-next-line nodeBuiltinImport:off - joins the local Magpie config path.
import * as NodePath from "node:path";

import { BUILT_IN_DRIVERS } from "./builtInDrivers.ts";

const DEFAULT_PORT = 3425;
const REQUEST_TIMEOUT_MS = 2_000;
const MAX_GATEWAY_CONFIG_BYTES = 16_384;
const MAX_HELLO_BYTES = 16_384;
const MAX_MODELS_BYTES = 2 * 1024 * 1024;
const UNAVAILABLE = "Magpie is unavailable on this computer.";
const ROUTING_GROUP_KEY = "routing";
const ROUTING_GROUP_NAME = "Magpie 路由组";

/** Magpie names for T3's own providers. Matching ignores case, spaces, `_` and `-`. */
const NATIVE_ALIASES: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
  ["codex", ["codex", "chatgpt", "openai-codex", "codex-cli"]],
  ["claudeAgent", ["claude", "claude-code", "claudeagent", "claude-cli"]],
  ["antigravity", ["agy", "agy-cli", "antigravity", "antigravity-cli"]],
  ["cursor", ["cursor", "cursor-agent", "cursor-cli"]],
  ["opencode", ["opencode", "open-code", "opencode-cli"]],
  ["kiro", ["kiro", "kiro-cli"]],
  ["pi", ["pi", "pi-cli"]],
  ["muse", ["muse", "muse-code", "muse-cli"]],
  ["fx", ["fx", "fx-cli"]],
];

const normalizeSupplier = (value: string) =>
  value
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replaceAll(/[\s_-]+/gu, "");

const SUPPLIER_NAMES = new Map<string, string>([
  ["codearts", "CodeArts"],
  ["doubao", "豆包工作"],
  ["gemini-web", "Gemini Web"],
  ["aws-quick", "Amazon Quick"],
]);

const SUPPLIER_ALIASES = new Map<string, string>([
  ["codearts", "codearts"],
  ["codearts-cli", "codearts"],
  ["code-arts", "codearts"],
  ["doubao", "doubao"],
  ["dou-bao", "doubao"],
  ["doubaowork", "doubao"],
  ["geminiweb", "gemini-web"],
  ["awsquick", "aws-quick"],
  ["amazonquick", "aws-quick"],
]);

const NATIVE_BY_ALIAS = new Map<string, string>();
// Aliases resolve to the built-in driver's kind, so one supplier cannot become two instances.
for (const [kind, aliases] of NATIVE_ALIASES) {
  const driver = BUILT_IN_DRIVERS.find((candidate) => candidate.driverKind === kind);
  if (!driver) continue;
  const label = kind === "codex" ? "ChatGPT/Codex" : driver.metadata.displayName;
  SUPPLIER_NAMES.set(kind, label);
  for (const alias of [kind, driver.metadata.displayName, ...aliases]) {
    const normalized = normalizeSupplier(alias);
    NATIVE_BY_ALIAS.set(normalized, label);
    SUPPLIER_ALIASES.set(normalized, kind);
  }
}

interface MagpieModel {
  id: string;
  name: string;
  reasoningLevels: string[];
  contextWindow?: number;
  maxOutputTokens?: number;
  image: boolean;
  tools: boolean;
}

interface MagpieSupplierGroup {
  key: string;
  name: string;
  models: MagpieModel[];
}

export interface MagpieDiscovery {
  port: number;
  groups: MagpieSupplierGroup[];
  skipped: string[];
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function text(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  return value.trim() || undefined;
}

function positiveInteger(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

function validPort(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= 65_535;
}

async function configuredPort(): Promise<number | undefined> {
  try {
    const file = await NodeFSP.open(
      NodePath.join(NodeOS.homedir(), ".config", "magpie", "gateway.json"),
      "r",
    );
    try {
      const buffer = Buffer.alloc(MAX_GATEWAY_CONFIG_BYTES + 1);
      const { bytesRead } = await file.read(buffer);
      if (bytesRead > MAX_GATEWAY_CONFIG_BYTES) return undefined;
      const gateway = record(JSON.parse(buffer.toString("utf8", 0, bytesRead)));
      const match = text(gateway?.addr)?.match(/^(?:[^/:]+|\[[^\]]+\]):([0-9]{1,5})$/u);
      const port = Number(match?.[1]);
      return validPort(port) ? port : undefined;
    } finally {
      await file.close();
    }
  } catch {
    return undefined;
  }
}

function requestJson(port: number, path: string, maxBytes: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    // Node's dedicated agent connects directly, including when the global HTTP agent uses a proxy.
    const request = NodeHttp.get(
      {
        hostname: "127.0.0.1",
        port,
        path,
        agent: false,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        headers: { Accept: "application/json" },
      },
      (response) => {
        const fail = () => reject(new Error(UNAVAILABLE));
        response.on("error", fail);
        if (response.statusCode !== 200) {
          response.destroy();
          fail();
          return;
        }

        const chunks: Buffer[] = [];
        let bytes = 0;
        response.on("data", (chunk: Buffer) => {
          bytes += chunk.length;
          if (bytes > maxBytes) {
            response.destroy();
            fail();
            return;
          }
          chunks.push(chunk);
        });
        response.on("end", () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks, bytes).toString("utf8")));
          } catch {
            fail();
          }
        });
      },
    );
    request.on("error", () => reject(new Error(UNAVAILABLE)));
  });
}

function supplierKey(value: string): string {
  const normalized = normalizeSupplier(value);
  return SUPPLIER_ALIASES.get(normalized) ?? value.normalize("NFKC").trim().toLowerCase();
}

export function nativeMagpieSupplierName(key: string): string | undefined {
  return NATIVE_BY_ALIAS.get(normalizeSupplier(key));
}

function magpieSupplierDisplayName(key: string, fallback: string): string {
  return SUPPLIER_NAMES.get(supplierKey(key)) ?? fallback;
}

export function stableMagpieInstanceId(key: string): string {
  const canonical = supplierKey(key);
  const slug = canonical.replaceAll(/[^a-z0-9_-]+/gu, "-").replace(/^-+|-+$/gu, "");
  // Leave room in the 64-character provider ID for an import collision suffix.
  if (slug === canonical && slug.length > 0 && slug.length <= 49) return `magpie-${slug}`;
  const suffix = NodeCrypto.createHash("sha256").update(canonical).digest("hex").slice(0, 12);
  return `magpie-${slug.slice(0, 36) || "supplier"}-${suffix}`;
}

function reasoningLevels(model: Record<string, unknown>): string[] {
  const simple: unknown[] = Array.isArray(model.reasoning_levels) ? model.reasoning_levels : [];
  const detailed: unknown[] = Array.isArray(model.supported_reasoning_levels)
    ? model.supported_reasoning_levels
    : [];
  // Keep Magpie's own level text (including case); dedupe case-insensitively only.
  const levels = new Map<string, string>();
  for (const item of [...simple, ...detailed]) {
    const level = text(record(item)?.effort ?? item);
    if (!level || !/^[a-zA-Z0-9_-]{1,24}$/u.test(level)) continue;
    const key = level.toLowerCase();
    if (!levels.has(key)) levels.set(key, level);
  }
  return [...levels.values()];
}

/** Magpie often repeats its supplier inside a model's display name. */
function modelDisplayName(
  value: string | undefined,
  id: string,
  names: ReadonlyArray<string>,
): string {
  const fallback = value ?? id;
  for (const name of names.filter(Boolean)) {
    const pattern = new RegExp(
      `^${name.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&")}(?:\\s*[-–:·]\\s*|\\s+)`,
      "iu",
    );
    if (pattern.test(fallback)) return fallback.replace(pattern, "");
  }
  return fallback;
}

function groupModels(catalog: unknown): Omit<MagpieDiscovery, "port"> {
  const data = record(catalog)?.data;
  if (!Array.isArray(data)) throw new Error(UNAVAILABLE);

  const groups = new Map<string, MagpieSupplierGroup>();
  const ids = new Set<string>();
  const skipped: string[] = [];
  for (const [index, entry] of data.entries()) {
    const model = record(entry);
    const id = text(model?.id);
    if (!model || !id || id.length > 512 || /[\s\p{Cc}]/u.test(id)) {
      skipped.push(`Magpie model entry ${index + 1} is missing a valid model ID.`);
      continue;
    }
    if (ids.has(id)) continue;
    ids.add(id);

    // Magpie's own routing groups have no supplier prefix; they are not native providers.
    const owner = id.includes("/") ? (text(model.owned_by) ?? id.split("/", 1)[0]) : undefined;
    if (id.includes("/") && (!owner || owner.length > 128 || /[@/\p{Cc}]/u.test(owner))) {
      skipped.push(`Magpie model entry ${index + 1} is missing a valid supplier ID.`);
      continue;
    }
    const key = owner ? supplierKey(owner) : ROUTING_GROUP_KEY;
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        name: owner === undefined ? ROUTING_GROUP_NAME : magpieSupplierDisplayName(key, owner),
        models: [],
      };
      groups.set(key, group);
    }
    const input = record(model.modalities)?.input;
    const contextWindow =
      positiveInteger(model.context_window) ??
      positiveInteger(model.context_length) ??
      positiveInteger(model.max_context_window) ??
      positiveInteger(model.max_input_tokens);
    const maxOutputTokens = positiveInteger(model.max_output_tokens);
    group.models.push({
      id,
      name: modelDisplayName(text(model.display_name), id, [group.name, key, owner ?? ""]),
      reasoningLevels: reasoningLevels(model),
      ...(contextWindow !== undefined && { contextWindow }),
      ...(maxOutputTokens !== undefined && { maxOutputTokens }),
      image: Array.isArray(input) && input.includes("image"),
      tools: model.tool_call === true,
    });
  }
  return { groups: [...groups.values()], skipped };
}

function magpiePortCandidates(
  explicitPort: number | undefined,
  configured: number | undefined,
): readonly number[] {
  if (explicitPort !== undefined) return [explicitPort];
  return configured !== undefined && configured !== DEFAULT_PORT
    ? [configured, DEFAULT_PORT]
    : [DEFAULT_PORT];
}

/**
 * The loopback port that identifies itself as Magpie. Usage readers call this before querying
 * the gateway's usage endpoints, so they do not probe unrelated local services.
 */
export async function discoverMagpieGatewayPort(options?: { port?: number }): Promise<number> {
  const explicitPort = options?.port;
  if (explicitPort !== undefined && !validPort(explicitPort)) throw new Error(UNAVAILABLE);
  const configured = explicitPort === undefined ? await configuredPort() : undefined;
  for (const port of magpiePortCandidates(explicitPort, configured)) {
    try {
      const hello = record(await requestJson(port, "/api/hello", MAX_HELLO_BYTES));
      if (hello?.name === "magpie") return port;
    } catch {
      continue;
    }
  }
  throw new Error(UNAVAILABLE);
}

export async function discoverMagpie(options?: { port?: number }): Promise<MagpieDiscovery> {
  const explicitPort = options?.port;
  if (explicitPort !== undefined && !validPort(explicitPort)) throw new Error(UNAVAILABLE);
  const configured = explicitPort === undefined ? await configuredPort() : undefined;
  const ports = magpiePortCandidates(explicitPort, configured);

  for (const port of ports) {
    try {
      const hello = record(await requestJson(port, "/api/hello", MAX_HELLO_BYTES));
      if (hello?.name !== "magpie") continue;
      return { port, ...groupModels(await requestJson(port, "/v1/models", MAX_MODELS_BYTES)) };
    } catch {
      continue;
    }
  }
  throw new Error(UNAVAILABLE);
}
