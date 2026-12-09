// @effect-diagnostics globalDate:off -- gateway timestamps are normalized at the loopback boundary.
// @effect-diagnostics-next-line nodeBuiltinImport:off - the gateway is a loopback HTTP server and must bypass proxy agents.
import * as NodeHttp from "node:http";

import * as Schema from "effect/Schema";

import { discoverMagpieGatewayPort } from "./MagpieDiscovery.ts";

const REQUEST_TIMEOUT_MS = 8_000;
const MAX_QUOTAS_BYTES = 4 * 1024 * 1024;
const MAX_USAGE_BYTES = 8 * 1024 * 1024;
const MAX_ACCOUNT_WINDOWS = 32;
const MAX_USAGE_MODELS = 500;
const MAX_USAGE_PROVIDERS = 100;
const MAX_TEXT = 512;

export type MagpieGatewayFailure = "gatewayUnreachable" | "gatewayBadResponse";

export interface MagpieQuotaWindow {
  readonly name: string;
  readonly usedPercent?: number;
  readonly remainingPercent?: number;
  readonly usedAmount?: number;
  readonly remainingAmount?: number;
  readonly limitAmount?: number;
  readonly unit?: string;
  readonly display?: string;
  readonly resetsAt?: string;
  readonly notReadSince?: string;
  readonly runsOutAt?: string;
  readonly secondary?: boolean;
}

export interface MagpieQuotaAccount {
  readonly provider: string;
  readonly name: string;
  readonly plan?: string;
  readonly account?: string;
  readonly alias?: string;
  readonly checkedAt?: string;
  readonly deferred: boolean;
  readonly readFailed: boolean;
  readonly detail?: string;
  readonly windows: readonly MagpieQuotaWindow[];
}

export interface MagpieUsageModel {
  readonly provider: string;
  readonly model: string;
  readonly calls: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly totalTokens: number;
  readonly costUsd?: number;
  readonly costKnown: boolean;
}

export interface MagpieUsageProvider {
  readonly provider: string;
  readonly calls: number;
  readonly totalTokens: number;
  readonly costUsd?: number;
  readonly costKnown: boolean;
}

export interface MagpieUsageSnapshot {
  readonly period?: string;
  readonly since?: string;
  readonly models: readonly MagpieUsageModel[];
  readonly providers: readonly MagpieUsageProvider[];
}

export interface MagpieGatewaySnapshot {
  readonly port: number;
  readonly checkedAt: string;
  readonly quotaFailure?: MagpieGatewayFailure;
  readonly usageFailure?: MagpieGatewayFailure;
  readonly quotas: readonly MagpieQuotaAccount[];
  readonly usage: MagpieUsageSnapshot | null;
}

const optionalText = Schema.optional(Schema.String);
const optionalNumber = Schema.optional(Schema.Number);
const optionalBoolean = Schema.optional(Schema.Boolean);

const QuotaWindow = Schema.Struct({
  name: Schema.String,
  used: optionalNumber,
  remaining: optionalNumber,
  display: optionalText,
  amount: optionalNumber,
  limit: optionalNumber,
  unit: optionalText,
  resetsAt: optionalText,
  notReadSince: optionalText,
  runsOutAt: optionalText,
  aside: optionalBoolean,
});
const QuotaAccount = Schema.Struct({
  provider: optionalText,
  name: optionalText,
  plan: optionalText,
  user: optionalText,
  alias: optionalText,
  readAt: optionalText,
  asOf: optionalText,
  readError: optionalText,
  readDeferred: optionalBoolean,
  windows: Schema.optional(Schema.Array(QuotaWindow)),
});
const QuotasResponse = Schema.Struct({
  data: Schema.Array(QuotaAccount),
});

const UsageModel = Schema.Struct({
  provider: optionalText,
  model: optionalText,
  id: optionalText,
  calls: optionalNumber,
  input: optionalNumber,
  output: optionalNumber,
  cache_read: optionalNumber,
  cache_write: optionalNumber,
  cost: optionalNumber,
  unpriced: optionalNumber,
});
const UsageProvider = Schema.Struct({
  provider: optionalText,
  calls: optionalNumber,
  input: optionalNumber,
  output: optionalNumber,
  cache_read: optionalNumber,
  cache_write: optionalNumber,
  cost: optionalNumber,
  unpriced: optionalNumber,
});
const UsageResponse = Schema.Struct({
  period: optionalText,
  since: optionalText,
  models: Schema.optional(Schema.Array(UsageModel)),
  providers: Schema.optional(Schema.Array(UsageProvider)),
});

const decodeQuotas = Schema.decodeUnknownOption(QuotasResponse);
const decodeUsage = Schema.decodeUnknownOption(UsageResponse);

function text(value: string | undefined, max = MAX_TEXT): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed.slice(0, max);
}

function finite(value: number | undefined): number | undefined {
  return value !== undefined && Number.isFinite(value) ? value : undefined;
}

/** Normalize ISO-ish provider timestamps, tolerating more fractional digits than Date parses. */
function normalizeGatewayTimestamp(value: string | undefined): string | undefined {
  const trimmed = text(value, 64);
  if (trimmed === undefined) return undefined;
  const truncated = trimmed.replace(/(\.\d{3})\d+/u, "$1");
  const millis = Date.parse(truncated);
  return Number.isFinite(millis) ? new Date(millis).toISOString() : undefined;
}

function clampPercent(value: number | undefined): number | undefined {
  const finiteValue = finite(value);
  if (finiteValue === undefined) return undefined;
  return Math.max(0, Math.min(100, finiteValue));
}

export function decodeMagpieQuotas(value: unknown): MagpieQuotaAccount[] | undefined {
  const decoded = decodeQuotas(value);
  if (decoded._tag === "None") return undefined;
  const accounts: MagpieQuotaAccount[] = [];
  for (const entry of decoded.value.data) {
    const provider = text(entry.provider, 128);
    if (provider === undefined) continue;
    const name = text(entry.name, 200) ?? provider;
    const windows: MagpieQuotaWindow[] = [];
    for (const window of (entry.windows ?? []).slice(0, MAX_ACCOUNT_WINDOWS)) {
      const label = text(window.name, 200);
      if (label === undefined) continue;
      const used = clampPercent(window.used);
      const remaining = clampPercent(window.remaining);
      const limit = finite(window.limit);
      const amount = finite(window.amount);
      const usedAmount =
        amount ?? (limit !== undefined && used !== undefined ? (limit * used) / 100 : undefined);
      windows.push({
        name: label,
        ...(used !== undefined ? { usedPercent: used } : {}),
        ...(remaining !== undefined ? { remainingPercent: remaining } : {}),
        ...(usedAmount !== undefined ? { usedAmount } : {}),
        ...(limit !== undefined && usedAmount !== undefined
          ? { remainingAmount: Math.max(0, limit - usedAmount) }
          : {}),
        ...(limit !== undefined ? { limitAmount: limit } : {}),
        ...(text(window.unit, 32) !== undefined ? { unit: text(window.unit, 32)! } : {}),
        ...(text(window.display, 300) !== undefined ? { display: text(window.display, 300)! } : {}),
        ...(normalizeGatewayTimestamp(window.resetsAt) !== undefined
          ? { resetsAt: normalizeGatewayTimestamp(window.resetsAt)! }
          : {}),
        ...(normalizeGatewayTimestamp(window.notReadSince) !== undefined
          ? { notReadSince: normalizeGatewayTimestamp(window.notReadSince)! }
          : {}),
        ...(normalizeGatewayTimestamp(window.runsOutAt) !== undefined
          ? { runsOutAt: normalizeGatewayTimestamp(window.runsOutAt)! }
          : {}),
        ...(window.aside === true ? { secondary: true } : {}),
      });
    }
    accounts.push({
      provider,
      name,
      ...(text(entry.plan, 200) !== undefined ? { plan: text(entry.plan, 200)! } : {}),
      ...(text(entry.user, 512) !== undefined ? { account: text(entry.user, 512)! } : {}),
      ...(text(entry.alias, 128) !== undefined ? { alias: text(entry.alias, 128)! } : {}),
      ...((normalizeGatewayTimestamp(entry.readAt) ?? normalizeGatewayTimestamp(entry.asOf)) !==
      undefined
        ? {
            checkedAt: (normalizeGatewayTimestamp(entry.readAt) ??
              normalizeGatewayTimestamp(entry.asOf))!,
          }
        : {}),
      deferred: entry.readDeferred === true,
      readFailed: text(entry.readError, 512) !== undefined,
      ...(text(entry.readError, 512) !== undefined ? { detail: text(entry.readError, 512)! } : {}),
      windows,
    });
  }
  return accounts;
}

export function decodeMagpieUsage(value: unknown): MagpieUsageSnapshot | undefined {
  const decoded = decodeUsage(value);
  if (decoded._tag === "None") return undefined;
  const models: MagpieUsageModel[] = [];
  for (const entry of (decoded.value.models ?? []).slice(0, MAX_USAGE_MODELS)) {
    const provider = text(entry.provider, 128);
    const model = text(entry.model, 512) ?? text(entry.id, 512);
    if (provider === undefined || model === undefined) continue;
    const calls = Math.max(0, Math.round(finite(entry.calls) ?? 0));
    const inputTokens = Math.max(0, Math.round(finite(entry.input) ?? 0));
    const outputTokens = Math.max(0, Math.round(finite(entry.output) ?? 0));
    const cacheReadTokens = Math.max(0, Math.round(finite(entry.cache_read) ?? 0));
    const cacheWriteTokens = Math.max(0, Math.round(finite(entry.cache_write) ?? 0));
    const totalTokens = inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens;
    const cost = finite(entry.cost);
    models.push({
      provider,
      model,
      calls,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      totalTokens,
      ...(cost !== undefined ? { costUsd: Math.max(0, cost) } : {}),
      costKnown: cost !== undefined && (entry.unpriced ?? 0) === 0,
    });
  }
  const providers: MagpieUsageProvider[] = [];
  for (const entry of (decoded.value.providers ?? []).slice(0, MAX_USAGE_PROVIDERS)) {
    const provider = text(entry.provider, 128);
    if (provider === undefined) continue;
    const totalTokens =
      Math.max(0, Math.round(finite(entry.input) ?? 0)) +
      Math.max(0, Math.round(finite(entry.output) ?? 0)) +
      Math.max(0, Math.round(finite(entry.cache_read) ?? 0)) +
      Math.max(0, Math.round(finite(entry.cache_write) ?? 0));
    const cost = finite(entry.cost);
    providers.push({
      provider,
      calls: Math.max(0, Math.round(finite(entry.calls) ?? 0)),
      totalTokens,
      ...(cost !== undefined ? { costUsd: Math.max(0, cost) } : {}),
      costKnown: cost !== undefined && (entry.unpriced ?? 0) === 0,
    });
  }
  return {
    ...(text(decoded.value.period, 32) !== undefined
      ? { period: text(decoded.value.period, 32)! }
      : {}),
    ...(text(decoded.value.since, 64) !== undefined
      ? { since: text(decoded.value.since, 64)! }
      : {}),
    models,
    providers,
  };
}

function requestJson(port: number, path: string, maxBytes: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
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
        const fail = () => reject(new Error("gateway bad response"));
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
    request.on("error", () => reject(new Error("gateway unreachable")));
  });
}

/**
 * Reads only the gateway's public usage endpoints. The caller never reads Magpie's package or
 * data files, so a gateway that moves its internals keeps this reader working or errors visibly.
 */
export async function readMagpieUsageSnapshot(options?: {
  readonly port?: number;
}): Promise<MagpieGatewaySnapshot> {
  const checkedAt = new Date().toISOString();
  let port: number;
  try {
    port = await discoverMagpieGatewayPort(options);
  } catch {
    return {
      port: options?.port ?? 3425,
      checkedAt,
      quotaFailure: "gatewayUnreachable",
      usageFailure: "gatewayUnreachable",
      quotas: [],
      usage: null,
    };
  }

  const [quotasResult, usageResult] = await Promise.allSettled([
    requestJson(port, "/v1/magpie/quotas", MAX_QUOTAS_BYTES),
    requestJson(port, "/v1/magpie/usage", MAX_USAGE_BYTES),
  ]);

  const quotas =
    quotasResult.status === "fulfilled" ? decodeMagpieQuotas(quotasResult.value) : undefined;
  const usage =
    usageResult.status === "fulfilled" ? decodeMagpieUsage(usageResult.value) : undefined;
  const failure = (result: PromiseSettledResult<unknown>): MagpieGatewayFailure =>
    result.status === "fulfilled" &&
    (result.value === undefined ||
      (typeof result.value === "object" && result.value !== null && !Array.isArray(result.value)))
      ? "gatewayBadResponse"
      : "gatewayUnreachable";

  return {
    port,
    checkedAt,
    ...(quotas === undefined ? { quotaFailure: failure(quotasResult) } : {}),
    ...(usage === undefined ? { usageFailure: failure(usageResult) } : {}),
    quotas: quotas ?? [],
    usage: usage ?? null,
  };
}
