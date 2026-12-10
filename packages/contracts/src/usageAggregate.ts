import * as Schema from "effect/Schema";

import { NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

/** Bump when a field changes incompatibly; additive fields need no bump. */
export const USAGE_AGGREGATE_CONTRACT_VERSION = 1 as const;

export const UsageAggregateSourceId = Schema.Literals(["native", "magpie", "localLogs"]);
export type UsageAggregateSourceId = typeof UsageAggregateSourceId.Type;

export const UsageAggregateSourceStatus = Schema.Literals(["ok", "partial", "unavailable"]);
export type UsageAggregateSourceStatus = typeof UsageAggregateSourceStatus.Type;

/**
 * Machine-readable reasons the UI translates. Raw provider or gateway text is kept in `detail`
 * for diagnostics and tooltips, never as the primary status line.
 */
export const UsageAggregateReason = Schema.Literals([
  "gatewayUnreachable",
  "gatewayBadResponse",
  "providerUnsupported",
  "providerProbeFailed",
  "needsUsageAccess",
  "noQuotaSource",
  "noQuotaWindows",
  "readDeferred",
  "readFailed",
  "staleWindow",
  "noLocalUsage",
  "environmentUnavailable",
]);
export type UsageAggregateReason = typeof UsageAggregateReason.Type;

export const UsageAggregateAccountSource = Schema.Literals(["native", "magpie"]);
export type UsageAggregateAccountSource = typeof UsageAggregateAccountSource.Type;

export const UsageAggregateWindowKind = Schema.Literals(["session", "weekly", "monthly", "other"]);
export type UsageAggregateWindowKind = typeof UsageAggregateWindowKind.Type;

/** Where a provider's own usage page lives when it exposes no queryable quota API. */
export const UsageAggregateExternalUsage = Schema.Struct({
  label: TrimmedNonEmptyString,
  url: TrimmedNonEmptyString,
});
export type UsageAggregateExternalUsage = typeof UsageAggregateExternalUsage.Type;

/**
 * Used and remaining stay separate because providers meter them differently: some report a
 * percentage, some report credits, tokens, or requests. `display` preserves the provider's own
 * wording for a tooltip; the UI must not derive one figure from the other when both are absent.
 */
export const UsageAggregateWindow = Schema.Struct({
  id: TrimmedNonEmptyString,
  label: TrimmedNonEmptyString,
  source: UsageAggregateAccountSource,
  kind: Schema.optional(UsageAggregateWindowKind),
  usedPercent: Schema.optional(Schema.Number),
  remainingPercent: Schema.optional(Schema.Number),
  usedAmount: Schema.optional(Schema.Number),
  remainingAmount: Schema.optional(Schema.Number),
  limitAmount: Schema.optional(Schema.Number),
  unit: Schema.optional(TrimmedNonEmptyString),
  display: Schema.optional(TrimmedNonEmptyString),
  resetsAt: Schema.optional(Schema.String),
  /** When this window is projected to run dry, from the gateway's own burn-rate estimate. */
  runsOutAt: Schema.optional(Schema.String),
  /** A named pool such as Gemini or Claude & GPT that meters this window separately. */
  pool: Schema.optional(TrimmedNonEmptyString),
  /** Tokens and cost held by this window, when the source reports them. */
  periodTokens: Schema.optional(Schema.Number),
  periodCostUsd: Schema.optional(Schema.Number),
  periodCalls: Schema.optional(Schema.Number),
  periodPriced: Schema.optional(Schema.Boolean),
  note: Schema.optional(UsageAggregateReason),
  /** A component pack or a child bucket that explains the main window. */
  secondary: Schema.optional(Schema.Boolean),
});
export type UsageAggregateWindow = typeof UsageAggregateWindow.Type;

export const UsageAggregateAccount = Schema.Struct({
  id: TrimmedNonEmptyString,
  label: TrimmedNonEmptyString,
  source: UsageAggregateAccountSource,
  /** A source name when several interfaces report the same provider. */
  sourceLabel: Schema.optional(TrimmedNonEmptyString),
  /** The provider's own plan kind, such as subscription or API credits. */
  kind: Schema.optional(TrimmedNonEmptyString),
  account: Schema.optional(TrimmedNonEmptyString),
  plan: Schema.optional(TrimmedNonEmptyString),
  checkedAt: Schema.optional(Schema.String),
  lastServedAt: Schema.optional(Schema.String),
  /** The subscription's paid-through date, when the gateway reports one. */
  subscriptionUntil: Schema.optional(Schema.String),
  externalUsage: Schema.optional(UsageAggregateExternalUsage),
  reason: Schema.optional(UsageAggregateReason),
  detail: Schema.optional(Schema.String),
  windows: Schema.Array(UsageAggregateWindow),
});
export type UsageAggregateAccount = typeof UsageAggregateAccount.Type;

export const UsageAggregateModel = Schema.Struct({
  model: TrimmedNonEmptyString,
  source: Schema.Literals(["magpie", "localLogs"]),
  calls: NonNegativeInt,
  inputTokens: NonNegativeInt,
  outputTokens: NonNegativeInt,
  cacheReadTokens: NonNegativeInt,
  cacheWriteTokens: NonNegativeInt,
  totalTokens: NonNegativeInt,
  costUsd: Schema.optional(Schema.Number),
  costKnown: Schema.Boolean,
});
export type UsageAggregateModel = typeof UsageAggregateModel.Type;

export const UsageAggregateUsageTotals = Schema.Struct({
  calls: NonNegativeInt,
  totalTokens: NonNegativeInt,
  costUsd: Schema.optional(Schema.Number),
  costKnown: Schema.Boolean,
});
export type UsageAggregateUsageTotals = typeof UsageAggregateUsageTotals.Type;

export const UsageAggregateProvider = Schema.Struct({
  key: TrimmedNonEmptyString,
  label: TrimmedNonEmptyString,
  quotaStatus: UsageAggregateSourceStatus,
  quotaReason: Schema.optional(UsageAggregateReason),
  accounts: Schema.Array(UsageAggregateAccount),
  models: Schema.Array(UsageAggregateModel),
  usage: Schema.optional(UsageAggregateUsageTotals),
});
export type UsageAggregateProvider = typeof UsageAggregateProvider.Type;

export const UsageAggregateSource = Schema.Struct({
  id: UsageAggregateSourceId,
  status: UsageAggregateSourceStatus,
  reason: Schema.optional(UsageAggregateReason),
  detail: Schema.optional(Schema.String),
  checkedAt: Schema.optional(Schema.String),
});
export type UsageAggregateSource = typeof UsageAggregateSource.Type;

export const UsageAggregateReport = Schema.Struct({
  contractVersion: Schema.Number,
  readAt: Schema.String,
  sources: Schema.Array(UsageAggregateSource),
  providers: Schema.Array(UsageAggregateProvider),
});
export type UsageAggregateReport = typeof UsageAggregateReport.Type;

export const UsageAggregateInput = Schema.Struct({});
export type UsageAggregateInput = typeof UsageAggregateInput.Type;
