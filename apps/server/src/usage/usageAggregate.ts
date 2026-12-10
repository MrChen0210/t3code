import type {
  ServerProvider,
  ServerProviderUsageWindow,
  UsageAggregateAccount,
  UsageAggregateModel,
  UsageAggregateProvider,
  UsageAggregateReason,
  UsageAggregateReport,
  UsageAggregateSource,
  UsageAggregateUsageTotals,
  UsageAggregateWindow,
  UsageAggregateWindowKind,
  UsageLimitSourceSnapshot,
} from "@t3tools/contracts";
import { USAGE_AGGREGATE_CONTRACT_VERSION } from "@t3tools/contracts";

import type {
  MagpieGatewaySnapshot,
  MagpieQuotaAccount,
  MagpieQuotaWindow,
  MagpieUsageModel,
} from "../provider/MagpieUsageGateway.ts";

const NATIVE_LABELS: Record<string, string> = {
  codex: "ChatGPT/Codex",
  antigravity: "Antigravity",
  claudeAgent: "Claude Code",
  claude: "Claude Code",
  cursor: "Cursor",
  grok: "Grok Build",
  opencode: "OpenCode",
  pi: "Pi",
  muse: "Muse Code",
};

const CANONICAL_LABELS: Record<string, string> = {
  codex: "ChatGPT/Codex",
  antigravity: "Antigravity",
  claude: "Claude Code",
  cursor: "Cursor",
  grok: "Grok Build",
  opencode: "OpenCode",
  pi: "Pi",
  muse: "Muse Code",
  codearts: "CodeArts",
  doubao: "豆包工作",
};

const PROVIDER_ORDER = [
  "codex",
  "antigravity",
  "claude",
  "codearts",
  "doubao",
  "grok",
  "cursor",
  "opencode",
  "pi",
  "muse",
] as const;

const WINDOW_KIND_ORDER: Record<UsageAggregateWindowKind, number> = {
  session: 0,
  weekly: 1,
  monthly: 2,
  other: 3,
};

const MAGPIE_ALIASES = new Map<string, string>([
  ["codex", "codex"],
  ["chatgpt", "codex"],
  ["openaicodex", "codex"],
  ["codexcli", "codex"],
  ["agy", "antigravity"],
  ["agycli", "antigravity"],
  ["antigravity", "antigravity"],
  ["antigravitycli", "antigravity"],
  ["claude", "claude"],
  ["claudeagent", "claude"],
  ["claudecode", "claude"],
  ["claudecli", "claude"],
  ["codearts", "codearts"],
  ["codeartscli", "codearts"],
  ["doubao", "doubao"],
  ["doubaowork", "doubao"],
  ["doubaoworkdirect", "doubao"],
  ["doubaoworkcli", "doubao"],
]);

const MAGPIE_INSTANCE_PREFIX = "magpie-";
const STABLE_INSTANCE_HASH = /-[0-9a-f]{12}$/u;

function normalizeKey(value: string): string {
  return value
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replaceAll(/[\s_-]+/gu, "");
}

function clean(value: unknown, max = 512): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length === 0 ? undefined : trimmed.slice(0, max);
}

function finite(value: number | undefined): number | undefined {
  return value !== undefined && Number.isFinite(value) ? value : undefined;
}

function percent(value: number | undefined): number | undefined {
  const number = finite(value);
  return number === undefined ? undefined : Math.max(0, Math.min(100, number));
}

function fallbackKey(value: string): string {
  const slug = value
    .normalize("NFKC")
    .trim()
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
  if (slug.length > 0 && slug.length <= 64) return slug;
  let hash = 0;
  for (const character of value) hash = (hash * 31 + character.codePointAt(0)!) | 0;
  return `provider-${Math.abs(hash).toString(36)}`;
}

/** Magpie provider keys fold into the same group as T3's own driver for the same account. */
function magpieProviderKey(provider: string): string {
  return MAGPIE_ALIASES.get(normalizeKey(provider)) ?? fallbackKey(provider);
}

function driverProviderKey(driver: string): string {
  return magpieProviderKey(driver);
}

/**
 * A Magpie-imported instance is a second channel for its supplier, not a second driver. Fold it
 * into the supplier's group so CodeArts (Magpie) does not look like another ChatGPT/Codex source.
 */
function nativeProviderKey(provider: ServerProvider): string {
  const instanceId = String(provider.instanceId);
  if (instanceId.startsWith(MAGPIE_INSTANCE_PREFIX)) {
    const supplier = instanceId
      .slice(MAGPIE_INSTANCE_PREFIX.length)
      .replace(STABLE_INSTANCE_HASH, "");
    return magpieProviderKey(supplier);
  }
  const driver = String(provider.driver);
  return driver === "claudeAgent" ? "claude" : fallbackKey(driver);
}

function providerLabel(key: string, fallback?: string): string {
  return CANONICAL_LABELS[key] ?? clean(fallback, 200) ?? key;
}

function windowKind(label: string): UsageAggregateWindowKind {
  const normalized = label.normalize("NFKC").toLowerCase();
  if (/(?:^|\D)(?:5|five)\s*(?:h|hour)|session|5小时/u.test(normalized)) return "session";
  if (/week|(?:^|\D)7\s*(?:d|day)|weekly|7天/u.test(normalized)) return "weekly";
  if (/month|(?:^|\D)30\s*(?:d|day)|monthly|billing|月/u.test(normalized)) return "monthly";
  return "other";
}

function sortWindows(windows: UsageAggregateWindow[]): UsageAggregateWindow[] {
  return windows.toSorted(
    (left, right) =>
      Number(left.secondary === true) - Number(right.secondary === true) ||
      WINDOW_KIND_ORDER[left.kind ?? "other"] - WINDOW_KIND_ORDER[right.kind ?? "other"] ||
      left.label.localeCompare(right.label),
  );
}

function magpieWindow(
  window: MagpieQuotaWindow,
  accountId: string,
  index: number,
): UsageAggregateWindow {
  return {
    id: `${accountId}:window:${index}`,
    label: window.name,
    source: "magpie",
    kind: windowKind(window.name),
    ...(window.usedPercent !== undefined ? { usedPercent: window.usedPercent } : {}),
    ...(window.remainingPercent !== undefined ? { remainingPercent: window.remainingPercent } : {}),
    ...(window.usedAmount !== undefined ? { usedAmount: window.usedAmount } : {}),
    ...(window.remainingAmount !== undefined ? { remainingAmount: window.remainingAmount } : {}),
    ...(window.limitAmount !== undefined ? { limitAmount: window.limitAmount } : {}),
    ...(window.unit !== undefined ? { unit: window.unit } : {}),
    ...(window.display !== undefined ? { display: window.display } : {}),
    ...(window.resetsAt !== undefined ? { resetsAt: window.resetsAt } : {}),
    ...(window.runsOutAt !== undefined ? { runsOutAt: window.runsOutAt } : {}),
    ...(window.pool !== undefined ? { pool: window.pool } : {}),
    ...(window.periodTokens !== undefined ? { periodTokens: window.periodTokens } : {}),
    ...(window.periodCostUsd !== undefined ? { periodCostUsd: window.periodCostUsd } : {}),
    ...(window.periodCalls !== undefined ? { periodCalls: window.periodCalls } : {}),
    ...(window.periodPriced !== undefined ? { periodPriced: window.periodPriced } : {}),
    ...(window.notReadSince !== undefined ? { note: "staleWindow" as const } : {}),
    ...(window.secondary === true ? { secondary: true } : {}),
  };
}

function magpieAccount(
  account: MagpieQuotaAccount,
  index: number,
): {
  readonly key: string;
  readonly account: UsageAggregateAccount;
} {
  const key = magpieProviderKey(account.provider);
  const accountId = `magpie:${key}:${index}`;
  return {
    key,
    account: {
      id: accountId,
      label: clean(account.alias, 128) ?? clean(account.account, 256) ?? account.name,
      source: "magpie",
      ...(account.kind !== undefined ? { kind: account.kind } : {}),
      ...(account.account !== undefined ? { account: account.account } : {}),
      ...(account.plan !== undefined ? { plan: account.plan } : {}),
      ...(account.checkedAt !== undefined ? { checkedAt: account.checkedAt } : {}),
      ...(account.lastServedAt !== undefined ? { lastServedAt: account.lastServedAt } : {}),
      ...(account.subscriptionUntil !== undefined
        ? { subscriptionUntil: account.subscriptionUntil }
        : {}),
      ...(account.readFailed
        ? { reason: "readFailed" as const }
        : account.deferred
          ? { reason: "readDeferred" as const }
          : {}),
      ...(account.detail !== undefined ? { detail: account.detail } : {}),
      windows: sortWindows(
        account.windows.map((window, windowIndex) => magpieWindow(window, accountId, windowIndex)),
      ),
    },
  };
}

function nativeWindow(
  window: ServerProviderUsageWindow,
  accountId: string,
  index: number,
): UsageAggregateWindow {
  const used = percent(window.usedPercent) ?? 0;
  return {
    id: `${accountId}:window:${index}`,
    label: window.label,
    source: "native",
    kind: window.kind,
    usedPercent: used,
    remainingPercent: Math.max(0, 100 - used),
    ...(window.resetsAt !== undefined ? { resetsAt: window.resetsAt } : {}),
  };
}

function limitsReason(
  limits: ServerProvider["usageLimits"],
  windowCount: number,
): UsageAggregateReason | undefined {
  return limits === undefined
    ? "noQuotaSource"
    : limits.needsUsageAccess === true
      ? "needsUsageAccess"
      : limits.unavailable?.reason === "unsupported"
        ? "providerUnsupported"
        : limits.unavailable?.reason === "probeFailed"
          ? "providerProbeFailed"
          : windowCount === 0
            ? "noQuotaWindows"
            : undefined;
}

function nativeAccount(provider: ServerProvider): UsageAggregateAccount {
  const limits = provider.usageLimits;
  const accountId = `native:${provider.instanceId}`;
  const label = clean(provider.displayName, 200) ?? providerLabel(nativeProviderKey(provider));
  const windows = sortWindows(
    (limits?.windows ?? []).map((window, index) => nativeWindow(window, accountId, index)),
  );
  const reason = limitsReason(limits, windows.length);
  return {
    id: accountId,
    label,
    source: "native",
    ...(limits?.checkedAt !== undefined ? { checkedAt: limits.checkedAt } : {}),
    ...(provider.auth?.email !== undefined ? { account: provider.auth.email } : {}),
    ...(provider.auth?.label !== undefined ? { plan: provider.auth.label } : {}),
    ...(limits?.externalUsage !== undefined ? { externalUsage: limits.externalUsage } : {}),
    ...(reason !== undefined ? { reason } : {}),
    ...(limits?.unavailable?.message !== undefined ? { detail: limits.unavailable.message } : {}),
    windows,
  };
}

function hubAccount(
  source: UsageLimitSourceSnapshot,
  account: UsageLimitSourceSnapshot["accounts"][number],
): {
  readonly key: string;
  readonly account: UsageAggregateAccount;
} {
  const key = driverProviderKey(String(account.driver));
  const accountId = `hub:${source.id}:${account.id}`;
  const windows = sortWindows(
    account.usageLimits.windows.map((window, index) => nativeWindow(window, accountId, index)),
  );
  const reason = limitsReason(account.usageLimits, windows.length);
  return {
    key,
    account: {
      id: accountId,
      label: clean(account.email, 200) ?? clean(account.plan, 200) ?? account.id,
      source: "native",
      sourceLabel: source.label,
      ...(account.email !== undefined ? { account: account.email } : {}),
      ...(account.plan !== undefined ? { plan: account.plan } : {}),
      checkedAt: account.usageLimits.checkedAt,
      ...(account.usageLimits.externalUsage !== undefined
        ? { externalUsage: account.usageLimits.externalUsage }
        : {}),
      ...(reason !== undefined ? { reason } : {}),
      ...(account.usageLimits.unavailable?.message !== undefined
        ? { detail: account.usageLimits.unavailable.message }
        : {}),
      windows,
    },
  };
}

function httpQuotaAccount(
  source: UsageLimitSourceSnapshot,
  account: NonNullable<UsageLimitSourceSnapshot["quotaAccounts"]>[number],
  providersByInstanceId: ReadonlyMap<string, ServerProvider>,
): {
  readonly key: string;
  readonly providerLabel: string;
  readonly account: UsageAggregateAccount;
} {
  const provider =
    account.providerInstanceId === undefined
      ? undefined
      : providersByInstanceId.get(String(account.providerInstanceId));
  const key = provider === undefined ? fallbackKey(source.label) : nativeProviderKey(provider);
  const providerName = provider === undefined ? source.label : providerLabel(key, source.label);
  const accountId = `http:${source.id}:${account.id}`;
  const windows = sortWindows(
    account.windows.map((window, index) => ({
      id: `${accountId}:window:${index}`,
      label: window.label,
      source: "native" as const,
      kind: window.kind,
      usedPercent: window.usedPercent,
      remainingPercent: Math.max(0, 100 - window.usedPercent),
      ...(window.resetsAt !== undefined ? { resetsAt: window.resetsAt } : {}),
    })),
  );
  return {
    key,
    providerLabel: providerName,
    account: {
      id: accountId,
      label: account.label,
      source: "native",
      sourceLabel: source.label,
      checkedAt: source.checkedAt,
      ...(windows.length === 0 ? { reason: "noQuotaWindows" as const } : {}),
      windows,
    },
  };
}

interface ProviderBuilder {
  key: string;
  label: string;
  accounts: UsageAggregateAccount[];
  models: Map<string, UsageAggregateModel>;
  usage?: UsageAggregateUsageTotals;
}

function providerBuilder(
  builders: Map<string, ProviderBuilder>,
  key: string,
  fallbackLabel: string,
): ProviderBuilder {
  const existing = builders.get(key);
  if (existing !== undefined) return existing;
  const created: ProviderBuilder = {
    key,
    label: providerLabel(key, fallbackLabel),
    accounts: [],
    models: new Map(),
  };
  builders.set(key, created);
  return created;
}

function addMagpieUsageModel(builder: ProviderBuilder, model: MagpieUsageModel): void {
  const key = `magpie\u0000${model.model}`;
  const existing = builder.models.get(key);
  if (existing === undefined) {
    builder.models.set(key, {
      model: model.model,
      source: "magpie",
      calls: model.calls,
      inputTokens: model.inputTokens,
      outputTokens: model.outputTokens,
      cacheReadTokens: model.cacheReadTokens,
      cacheWriteTokens: model.cacheWriteTokens,
      totalTokens:
        model.inputTokens + model.outputTokens + model.cacheReadTokens + model.cacheWriteTokens,
      ...(model.costUsd !== undefined ? { costUsd: model.costUsd } : {}),
      costKnown: model.costKnown,
    });
    return;
  }
  const totalTokens =
    existing.inputTokens +
    existing.outputTokens +
    existing.cacheReadTokens +
    existing.cacheWriteTokens +
    model.inputTokens +
    model.outputTokens +
    model.cacheReadTokens +
    model.cacheWriteTokens;
  builder.models.set(key, {
    ...existing,
    calls: existing.calls + model.calls,
    inputTokens: existing.inputTokens + model.inputTokens,
    outputTokens: existing.outputTokens + model.outputTokens,
    cacheReadTokens: existing.cacheReadTokens + model.cacheReadTokens,
    cacheWriteTokens: existing.cacheWriteTokens + model.cacheWriteTokens,
    totalTokens,
    ...(existing.costUsd !== undefined || model.costUsd !== undefined
      ? { costUsd: (existing.costUsd ?? 0) + (model.costUsd ?? 0) }
      : {}),
    costKnown: existing.costKnown && model.costKnown,
  });
}

function finalizeProvider(builder: ProviderBuilder): UsageAggregateProvider {
  const accounts = builder.accounts.toSorted(
    (left, right) =>
      Number(right.windows.length > 0) - Number(left.windows.length > 0) ||
      (left.sourceLabel ?? left.source).localeCompare(right.sourceLabel ?? right.source) ||
      left.label.localeCompare(right.label),
  );
  const withWindows = accounts.filter((account) => account.windows.length > 0);
  const firstReason = accounts.find((account) => account.reason !== undefined)?.reason;
  // A provider whose own probe offers no API is not a failure when Magpie or a hub reports the
  // same account. Only a source that should have data and did not (failed or stale) degrades it.
  const blockingReasons = accounts
    .map((account) => account.reason)
    .filter(
      (reason): reason is UsageAggregateReason =>
        reason !== undefined &&
        reason !== "noQuotaSource" &&
        reason !== "providerUnsupported" &&
        reason !== "readDeferred" &&
        reason !== "staleWindow",
    );
  const quotaStatus =
    withWindows.length === 0 ? "unavailable" : blockingReasons.length > 0 ? "partial" : "ok";
  const quotaReason =
    quotaStatus === "unavailable"
      ? (firstReason ?? (accounts.length === 0 ? "noQuotaSource" : "noQuotaWindows"))
      : blockingReasons[0];
  return {
    key: builder.key,
    label: builder.label,
    quotaStatus,
    ...(quotaReason !== undefined ? { quotaReason } : {}),
    accounts,
    models: [...builder.models.values()].toSorted(
      (left, right) =>
        right.totalTokens - left.totalTokens ||
        right.calls - left.calls ||
        left.model.localeCompare(right.model),
    ),
    ...(builder.usage !== undefined ? { usage: builder.usage } : {}),
  };
}

function nativeSource(
  providers: readonly ServerProvider[],
  hubSources: readonly UsageLimitSourceSnapshot[],
): UsageAggregateSource {
  const providerLimits = providers
    .filter((provider) => provider.enabled)
    .map((provider) => provider.usageLimits);
  const hubAccounts = hubSources.flatMap((source) => source.accounts);
  const httpAccounts = hubSources.flatMap((source) => source.quotaAccounts ?? []);
  const configured =
    providerLimits.filter((limits) => limits !== undefined).length +
    hubAccounts.length +
    httpAccounts.length;
  const configuredProviders = providerLimits.length + hubAccounts.length + httpAccounts.length;
  const withWindows =
    providerLimits.filter((limits) => (limits?.windows.length ?? 0) > 0).length +
    hubAccounts.filter((account) => account.usageLimits.windows.length > 0).length +
    httpAccounts.filter((account) => account.windows.length > 0).length;
  if (configured === 0) {
    return { id: "native", status: "unavailable", reason: "noQuotaSource" };
  }
  return withWindows === configuredProviders
    ? { id: "native", status: "ok", detail: `${configuredProviders} provider accounts` }
    : withWindows > 0
      ? {
          id: "native",
          status: "partial",
          reason: "noQuotaWindows",
          detail: `${withWindows} of ${configuredProviders} provider accounts readable`,
        }
      : { id: "native", status: "unavailable", reason: "noQuotaWindows" };
}

function magpieSource(snapshot: MagpieGatewaySnapshot): UsageAggregateSource {
  if (snapshot.quotaFailure !== undefined) {
    return {
      id: "magpie",
      status: "unavailable",
      reason: snapshot.quotaFailure,
      checkedAt: snapshot.checkedAt,
    };
  }
  if (snapshot.quotas.length === 0) {
    return {
      id: "magpie",
      status: "unavailable",
      reason: "noQuotaSource",
      checkedAt: snapshot.checkedAt,
    };
  }
  const readable = snapshot.quotas.filter((account) => account.windows.length > 0);
  const readFailed = snapshot.quotas.some((account) => account.readFailed);
  const deferred = snapshot.quotas.some((account) => account.deferred);
  const detail = `${readable.length} of ${snapshot.quotas.length} accounts readable`;
  if (readable.length === snapshot.quotas.length && !readFailed) {
    return {
      id: "magpie",
      status: "ok",
      ...(deferred ? { detail } : {}),
      checkedAt: snapshot.checkedAt,
    };
  }
  if (readable.length > 0) {
    return {
      id: "magpie",
      status: "partial",
      reason: readFailed ? "readFailed" : deferred ? "readDeferred" : "noQuotaWindows",
      detail,
      checkedAt: snapshot.checkedAt,
    };
  }
  return {
    id: "magpie",
    status: "unavailable",
    reason: readFailed ? "readFailed" : deferred ? "readDeferred" : "noQuotaWindows",
    checkedAt: snapshot.checkedAt,
  };
}

/**
 * Pure merge of provider-reported limits, app-configured usage sources, and the Magpie gateway's
 * public quota and usage endpoints. Local transcript totals stay in the existing Usage service and
 * are joined in the client, so one report does not trigger a second expensive transcript scan.
 */
export function buildUsageAggregateReport(input: {
  readonly providers: readonly ServerProvider[];
  readonly magpie: MagpieGatewaySnapshot;
  readonly usageLimitSources?: readonly UsageLimitSourceSnapshot[];
  readonly readAt: string;
}): UsageAggregateReport {
  const builders = new Map<string, ProviderBuilder>();
  const providersByInstanceId = new Map(
    input.providers.map((provider) => [String(provider.instanceId), provider]),
  );
  const hubSources = input.usageLimitSources ?? [];

  for (const provider of input.providers) {
    if (!provider.enabled) continue;
    const builder = providerBuilder(
      builders,
      nativeProviderKey(provider),
      NATIVE_LABELS[String(provider.driver)] ?? String(provider.driver),
    );
    builder.accounts.push(nativeAccount(provider));
  }

  for (const source of hubSources) {
    for (const account of source.accounts) {
      const mapped = hubAccount(source, account);
      const builder = providerBuilder(builders, mapped.key, source.label);
      builder.accounts.push(mapped.account);
    }
    for (const account of source.quotaAccounts ?? []) {
      const mapped = httpQuotaAccount(source, account, providersByInstanceId);
      const builder = providerBuilder(builders, mapped.key, mapped.providerLabel);
      builder.accounts.push(mapped.account);
    }
  }

  input.magpie.quotas.forEach((account, index) => {
    const mapped = magpieAccount(account, index);
    const builder = providerBuilder(builders, mapped.key, account.name);
    builder.accounts.push(mapped.account);
  });

  const magpieUsageByProvider = new Map<string, UsageAggregateUsageTotals>();
  for (const usage of input.magpie.usage?.providers ?? []) {
    const key = magpieProviderKey(usage.provider);
    const builder = providerBuilder(builders, key, usage.provider);
    const current = magpieUsageByProvider.get(key);
    const costKnown = (current?.costKnown ?? true) && usage.costKnown;
    const costUsd =
      current?.costUsd !== undefined || usage.costUsd !== undefined
        ? (current?.costUsd ?? 0) + (usage.costUsd ?? 0)
        : undefined;
    const totals: UsageAggregateUsageTotals = {
      calls: (current?.calls ?? 0) + usage.calls,
      totalTokens: (current?.totalTokens ?? 0) + usage.totalTokens,
      ...(costUsd !== undefined ? { costUsd } : {}),
      costKnown,
    };
    magpieUsageByProvider.set(key, totals);
    builder.usage = totals;
  }

  for (const model of input.magpie.usage?.models ?? []) {
    const key = magpieProviderKey(model.provider);
    const builder = providerBuilder(builders, key, model.provider);
    addMagpieUsageModel(builder, model);
  }
  // A model-only provider still needs a headline even when the gateway omitted its provider row.
  for (const builder of builders.values()) {
    if (builder.usage !== undefined) continue;
    const models = [...builder.models.values()];
    if (models.length === 0) continue;
    const costKnown = models.every((model) => model.costKnown);
    builder.usage = {
      calls: models.reduce((total, model) => total + model.calls, 0),
      totalTokens: models.reduce((total, model) => total + model.totalTokens, 0),
      ...(models.some((model) => model.costUsd !== undefined)
        ? { costUsd: models.reduce((total, model) => total + (model.costUsd ?? 0), 0) }
        : {}),
      costKnown,
    };
  }

  const providers = [...builders.values()].map(finalizeProvider).toSorted((left, right) => {
    const leftOrder = PROVIDER_ORDER.indexOf(left.key as (typeof PROVIDER_ORDER)[number]);
    const rightOrder = PROVIDER_ORDER.indexOf(right.key as (typeof PROVIDER_ORDER)[number]);
    return (
      (leftOrder === -1 ? PROVIDER_ORDER.length : leftOrder) -
        (rightOrder === -1 ? PROVIDER_ORDER.length : rightOrder) ||
      left.label.localeCompare(right.label)
    );
  });

  return {
    contractVersion: USAGE_AGGREGATE_CONTRACT_VERSION,
    readAt: input.readAt,
    sources: [nativeSource(input.providers, hubSources), magpieSource(input.magpie)],
    providers,
  };
}
