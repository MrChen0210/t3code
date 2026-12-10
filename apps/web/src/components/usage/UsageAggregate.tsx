import type {
  EnvironmentId,
  UsageAggregateAccount,
  UsageAggregateProvider,
  UsageAggregateReason,
  UsageAggregateReport,
  UsageAggregateSource,
  UsageAggregateSourceStatus,
  UsageAggregateWindow,
  UsageProviderKind,
} from "@t3tools/contracts";
import { useAtomCommand } from "~/state/use-atom-command";
import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg, T, useGT, useLocale, useMessages, plural, part } from "gt-react";
import { type ReactNode, useEffect, useState } from "react";
import {
  CircleAlertIcon,
  CircleDollarSignIcon,
  Clock3Icon,
  PiggyBankIcon,
  BotIcon,
} from "lucide-react";

import {
  formatCount,
  formatDateTimeShort,
  formatPercent,
  formatTokens,
  formatUsd,
} from "@t3tools/shared/usageFormat";
import { isModelCostUnknown, type MergedUsage } from "@t3tools/shared/usageMerge";
import { refreshUsageLimits } from "@t3tools/client-runtime/state/usage";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";

import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { Skeleton } from "../ui/skeleton";
import { Toggle, ToggleGroup } from "../ui/toggle-group";
import { PROVIDER_PRESENTATION } from "./usageProviders";

const STATUS_MESSAGES = {
  ok: msg("Available"),
  partial: msg("Partially available"),
  unavailable: msg("Cannot read"),
} as const satisfies Record<UsageAggregateSourceStatus, string>;

const REASON_MESSAGES = {
  gatewayUnreachable: msg("Could not reach the local Magpie gateway"),
  gatewayBadResponse: msg("The Magpie gateway returned an unreadable answer"),
  providerUnsupported: msg("This provider exposes no queryable quota interface"),
  providerProbeFailed: msg("Reading this provider's quota failed"),
  needsUsageAccess: msg("Allow usage access for this provider first"),
  noQuotaSource: msg("No usable quota source was found"),
  noQuotaWindows: msg("The provider returned no quota windows"),
  readDeferred: msg("This quota was read later and may be stale"),
  readFailed: msg("The last quota read failed"),
  staleWindow: msg("This window has not been read yet"),
  noLocalUsage: msg("No local session records were found"),
  environmentUnavailable: msg("The environment is disconnected or not allowed to read usage"),
} as const satisfies Record<UsageAggregateReason, string>;

const SOURCE_MESSAGES = {
  magpie: msg("Magpie gateway"),
  native: msg("Provider-reported"),
  localLogs: msg("Local session logs"),
} as const;

function reasonLabel(reason: UsageAggregateReason | undefined, m: ReturnType<typeof useMessages>) {
  return reason === undefined ? null : m(REASON_MESSAGES[reason]);
}

function statusLabel(status: UsageAggregateSourceStatus, m: ReturnType<typeof useMessages>) {
  return m(STATUS_MESSAGES[status]);
}

function statusTone(status: UsageAggregateSourceStatus): string {
  return status === "ok"
    ? "border-success/30 bg-success/10 text-success"
    : status === "partial"
      ? "border-warning/30 bg-warning/10 text-warning-foreground"
      : "border-destructive/30 bg-destructive/10 text-destructive";
}

function StatusChip({
  status,
  m,
}: {
  readonly status: UsageAggregateSourceStatus;
  readonly m: ReturnType<typeof useMessages>;
}) {
  return (
    <span className={`rounded-full border px-2 py-0.5 text-3xs font-medium ${statusTone(status)}`}>
      {statusLabel(status, m)}
    </span>
  );
}

function providerColor(key: string): string {
  return key in PROVIDER_PRESENTATION
    ? PROVIDER_PRESENTATION[key as UsageProviderKind].color
    : key === "codearts"
      ? "#4f83cc"
      : key === "doubao"
        ? "#d97757"
        : "var(--contrast-foreground)";
}

function providerName(key: string, fallback: string): string {
  if (key in PROVIDER_PRESENTATION) return PROVIDER_PRESENTATION[key as UsageProviderKind].label;
  return fallback;
}

function kindLabel(kind: string, m: ReturnType<typeof useMessages>): string {
  return kind === "subscription" ? m(msg("subscription")) : kind;
}

function formatAmount(value: number, locale: string): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(value);
}

function unitLabel(
  unit: string | undefined,
  m: ReturnType<typeof useMessages>,
): string | undefined {
  if (unit === undefined) return undefined;
  return unit === "credits" ? m(msg("credits")) : unit;
}

function remainingPercent(window: UsageAggregateWindow): number | null {
  if (window.remainingPercent !== undefined) return window.remainingPercent;
  if (window.usedPercent !== undefined) return Math.max(0, 100 - window.usedPercent);
  return null;
}

function usedPercent(window: UsageAggregateWindow): number | null {
  if (window.usedPercent !== undefined) return window.usedPercent;
  if (window.remainingPercent !== undefined) return Math.max(0, 100 - window.remainingPercent);
  return null;
}

function remainingLabel(value: number): string {
  if (value > 0 && value < 1) return "<1%";
  if (value > 99 && value < 100) return ">99%";
  return `${Math.round(value)}%`;
}

function resetDuration(resetsAt: string | undefined, now: number): number | null {
  if (resetsAt === undefined) return null;
  const millis = Date.parse(resetsAt);
  return Number.isFinite(millis) ? Math.max(0, millis - now) : null;
}

function useClock(): number {
  const [now, setNow] = useState(() => Date.now());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a reset countdown must advance between explicit refreshes
  useEffect(() => {
    const timer = globalThis.setInterval(() => setNow(Date.now()), 30_000);
    return () => globalThis.clearInterval(timer);
  }, []);
  return now;
}

function QuotaRing({
  remaining,
  color,
  label,
}: {
  readonly remaining: number;
  readonly color: string;
  readonly label: string;
}) {
  const clamped = Math.max(0, Math.min(100, remaining));
  const radius = 26;
  const circumference = 2 * Math.PI * radius;
  return (
    <div className="relative size-20 shrink-0" role="img" aria-label={label}>
      <svg viewBox="0 0 64 64" className="size-full -rotate-90" aria-hidden>
        <circle cx="32" cy="32" r={radius} fill="none" stroke="var(--muted)" strokeWidth="6" />
        {clamped > 0 ? (
          <circle
            cx="32"
            cy="32"
            r={radius}
            fill="none"
            stroke={color}
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray={`${(clamped / 100) * circumference} ${circumference}`}
          />
        ) : null}
      </svg>
      <span className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-lg leading-none font-semibold text-foreground tabular-nums">
          {remainingLabel(clamped)}
        </span>
      </span>
    </div>
  );
}
function WindowAmount({
  window,
  locale,
  m,
}: {
  readonly window: UsageAggregateWindow;
  readonly locale: string;
  readonly m: ReturnType<typeof useMessages>;
}) {
  const gt = useGT();
  const unit = unitLabel(window.unit, m);
  if (window.display !== undefined) {
    return <span className="truncate">{window.display}</span>;
  }
  if (window.usedAmount !== undefined && window.limitAmount !== undefined) {
    return (
      <span className="tabular-nums">
        {gt`${{ used: formatAmount(window.usedAmount, locale) }} / ${{ limit: formatAmount(window.limitAmount, locale) }}`}
        {unit ? ` ${unit}` : ""}
      </span>
    );
  }
  if (window.usedAmount !== undefined) {
    return (
      <span className="tabular-nums">
        {gt`${{ amount: formatAmount(window.usedAmount, locale) }}`}
        {unit ? ` ${unit}` : ""} {gt`used`}
      </span>
    );
  }
  return null;
}

function WindowRow({
  window,
  color,
  now,
  muted,
}: {
  readonly window: UsageAggregateWindow;
  readonly color: string;
  readonly now: number;
  readonly muted?: boolean;
}) {
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const remaining = remainingPercent(window);
  const used = usedPercent(window);
  const resetsIn = resetDuration(window.resetsAt, now);
  const periodCost =
    window.periodCostUsd !== undefined && window.periodPriced !== false
      ? formatUsd(window.periodCostUsd, locale)
      : window.periodCostUsd !== undefined
        ? m(msg("unpriced"))
        : null;
  return (
    <div className={`flex min-w-0 flex-col gap-1.5 ${muted ? "opacity-70" : ""}`}>
      <div className="flex min-w-0 items-baseline justify-between gap-3">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="truncate text-xs font-medium text-foreground">{window.label}</span>
          {window.pool !== undefined ? (
            <span className="shrink-0 rounded-full border border-border/60 px-1.5 py-px text-3xs text-muted-foreground">
              {window.pool}
            </span>
          ) : null}
        </span>
        <span className="shrink-0 text-xs font-semibold text-foreground tabular-nums">
          {remaining === null ? "-" : remainingLabel(remaining)}
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full"
          style={{
            width: `${remaining ?? 0}%`,
            backgroundColor: remaining !== null && remaining <= 10 ? "var(--destructive)" : color,
          }}
        />
      </div>
      <div className="flex min-w-0 items-baseline justify-between gap-3 text-2xs text-muted-foreground">
        <span className="min-w-0 truncate">
          <WindowAmount window={window} locale={locale} m={m} />
          {used === null || window.display !== undefined ? null : (
            <span className="ms-1 tabular-nums">
              {gt`${{ percent: formatPercent(used / 100, 1, locale) }} used`}
            </span>
          )}
        </span>
        <span className="shrink-0 tabular-nums">
          {resetsIn === null
            ? gt`No reset time`
            : resetsIn === 0
              ? gt`Resets now`
              : gt`Resets in ${{ duration: formatDuration(resetsIn, m) }}`}
        </span>
      </div>
      {periodCost !== null || window.periodTokens !== undefined ? (
        <div className="flex items-center gap-1.5 text-2xs text-muted-foreground">
          {window.periodTokens !== undefined ? (
            <span className="tabular-nums">{gt`${{ tokens: formatTokens(window.periodTokens) }} tokens in window`}</span>
          ) : null}
          {window.periodTokens !== undefined && periodCost !== null ? (
            <span aria-hidden>·</span>
          ) : null}
          {periodCost !== null ? <span className="tabular-nums">{periodCost}</span> : null}
        </div>
      ) : null}
    </div>
  );
}

function AccountCard({
  provider,
  account,
  hour12,
  now,
}: {
  readonly provider: UsageAggregateProvider;
  readonly account: UsageAggregateAccount;
  readonly hour12: boolean;
  readonly now: number;
}) {
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const color = providerColor(provider.key);
  const primaryWindows = account.windows.filter((window) => window.secondary !== true);
  // A gateway may mark every window as an aside when a provider meters each model family
  // separately. They are still that account's only quotas, so promote them.
  const primary = primaryWindows.length > 0 ? primaryWindows : account.windows;
  const secondary =
    primaryWindows.length > 0 ? account.windows.filter((window) => window.secondary === true) : [];
  const focus = primary.toSorted(
    (left, right) => (remainingPercent(left) ?? 0) - (remainingPercent(right) ?? 0),
  )[0];
  const focusRemaining = focus === undefined ? null : remainingPercent(focus);
  const sourceLabel =
    account.source === "magpie"
      ? m(SOURCE_MESSAGES.magpie)
      : (account.sourceLabel ?? m(SOURCE_MESSAGES.native));
  return (
    <article className="flex min-w-0 flex-col gap-3 rounded-xl border border-border/60 bg-card/60 p-4">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span
          aria-hidden
          className="size-2 shrink-0 rounded-full"
          style={{ backgroundColor: color }}
        />
        <span className="min-w-0 truncate text-sm font-medium text-foreground">
          {account.label}
        </span>
        {account.plan !== undefined ? (
          <span className="text-xs text-muted-foreground">{account.plan}</span>
        ) : null}
        <span className="rounded-full border border-border/60 px-2 py-0.5 text-3xs text-muted-foreground">
          {sourceLabel}
        </span>
        {account.kind !== undefined ? (
          <span className="rounded-full border border-border/60 px-2 py-0.5 text-3xs text-muted-foreground">
            {kindLabel(account.kind, m)}
          </span>
        ) : null}
        {account.reason !== undefined ? (
          <span className="rounded-full border border-warning/30 bg-warning/10 px-2 py-0.5 text-3xs text-warning-foreground">
            {reasonLabel(account.reason, m)}
          </span>
        ) : null}
      </div>
      <div className="flex min-w-0 items-center gap-3">
        {focusRemaining === null ? (
          <div className="flex size-20 shrink-0 items-center justify-center rounded-full border border-dashed border-border/60 text-xs text-muted-foreground">
            -
          </div>
        ) : (
          <QuotaRing
            remaining={focusRemaining}
            color={focusRemaining <= 10 ? "var(--destructive)" : color}
            label={
              focus === undefined
                ? account.label
                : gt`${{ label: focus.label }}: ${{ remaining: remainingLabel(focusRemaining) }} left`
            }
          />
        )}
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          {primary.length === 0 ? (
            <p className="text-xs text-muted-foreground">{gt`No readable quota windows yet.`}</p>
          ) : (
            primary.map((window) => (
              <WindowRow key={window.id} window={window} color={color} now={now} />
            ))
          )}
          {secondary.length > 0 ? (
            <div className="flex flex-col gap-1 border-t border-border/40 pt-2">
              <span className="text-3xs font-medium tracking-wide text-muted-foreground uppercase">
                {gt`Included packs`}
              </span>
              {secondary.map((window) => (
                <WindowRow key={window.id} window={window} color={color} now={now} muted />
              ))}
            </div>
          ) : null}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-3xs text-muted-foreground">
        {account.account !== undefined ? <span className="truncate">{account.account}</span> : null}
        {account.checkedAt !== undefined ? (
          <span className="tabular-nums">
            {gt`read ${{ time: formatDateTimeShort(account.checkedAt, undefined, hour12, locale) }}`}
          </span>
        ) : null}
        {account.lastServedAt !== undefined ? (
          <span className="tabular-nums">
            {gt`last used ${{ time: formatDateTimeShort(account.lastServedAt, undefined, hour12, locale) }}`}
          </span>
        ) : null}
        {account.subscriptionUntil !== undefined ? (
          <span className="tabular-nums">
            {gt`paid through ${{ time: formatDateTimeShort(account.subscriptionUntil, undefined, hour12, locale) }}`}
          </span>
        ) : null}
        {account.externalUsage !== undefined ? (
          <span className="ms-auto text-muted-foreground">{account.externalUsage.label}</span>
        ) : null}
      </div>
    </article>
  );
}

function ProviderQuotaSection({
  provider,
  hour12,
  now,
}: {
  readonly provider: UsageAggregateProvider;
  readonly hour12: boolean;
  readonly now: number;
}) {
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const readable = provider.accounts.filter((account) => account.windows.length > 0);
  if (readable.length === 0) return null;
  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span
          aria-hidden
          className="size-2.5 rounded-full"
          style={{ backgroundColor: providerColor(provider.key) }}
        />
        <h3 className="text-sm font-medium text-foreground">{provider.label}</h3>
        <StatusChip status={provider.quotaStatus} m={m} />
        {provider.usage !== undefined ? (
          <span className="ms-auto text-xs text-muted-foreground tabular-nums">
            {gt`${{ calls: formatCount(provider.usage.calls, locale) }} calls · ${{ tokens: formatTokens(provider.usage.totalTokens) }} tokens`}
            {provider.usage.costUsd !== undefined && provider.usage.costKnown
              ? ` · ${formatUsd(provider.usage.costUsd, locale)}`
              : null}
          </span>
        ) : null}
      </div>
      <div className="grid gap-3 lg:grid-cols-2">
        {readable.map((account) => (
          <AccountCard
            key={account.id}
            provider={provider}
            account={account}
            hour12={hour12}
            now={now}
          />
        ))}
      </div>
    </section>
  );
}
function reasonHint(reason: UsageAggregateReason | undefined) {
  switch (reason) {
    case "needsUsageAccess":
      return msg("Allow usage access in Settings → Providers, then refresh.");
    case "providerUnsupported":
      return msg(
        "No quota API is available. Local session logs still cover this provider's tokens and cost.",
      );
    case "gatewayUnreachable":
    case "gatewayBadResponse":
      return msg("Check that Magpie is running, then refresh.");
    case "providerProbeFailed":
    case "readFailed":
      return msg("Refresh provider status, or sign in again in the provider or Magpie.");
    case "readDeferred":
      return msg("Magpie reads this quota in the background; refresh again later.");
    case "environmentUnavailable":
      return msg("Reconnect this environment, then refresh.");
    default:
      return null;
  }
}

function IssueCard({
  environmentLabel,
  provider,
  account,
  hour12,
}: {
  readonly environmentLabel: string;
  readonly provider: UsageAggregateProvider;
  readonly account: UsageAggregateAccount;
  readonly hour12: boolean;
}) {
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const reason = account.reason ?? provider.quotaReason;
  const hint = reasonHint(reason);
  const sourceLabel =
    account.source === "magpie"
      ? m(SOURCE_MESSAGES.magpie)
      : (account.sourceLabel ?? m(SOURCE_MESSAGES.native));
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-lg border border-dashed border-border/70 bg-background/40 p-3">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <CircleAlertIcon className="size-3.5 shrink-0 text-warning-foreground" aria-hidden />
        <span className="text-xs font-medium text-foreground">{provider.label}</span>
        <span className="min-w-0 truncate text-xs text-muted-foreground">{account.label}</span>
        <span className="rounded-full border border-border/60 px-2 py-0.5 text-3xs text-muted-foreground">
          {sourceLabel}
        </span>
        <span className="ms-auto text-3xs text-muted-foreground">{environmentLabel}</span>
      </div>
      <p className="text-xs text-foreground">
        {reasonLabel(reason, m) ?? m(msg("No quota windows reported."))}
      </p>
      {hint !== null ? <p className="text-2xs text-muted-foreground">{m(hint)}</p> : null}
      {account.detail !== undefined ? (
        <p className="text-2xs text-muted-foreground">{account.detail}</p>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-3xs text-muted-foreground">
        {account.account !== undefined ? <span className="truncate">{account.account}</span> : null}
        {account.checkedAt !== undefined ? (
          <span className="tabular-nums">
            {gt`read ${{ time: formatDateTimeShort(account.checkedAt, undefined, hour12, locale) }}`}
          </span>
        ) : null}
        {account.externalUsage !== undefined ? (
          <span className="ms-auto text-muted-foreground">{account.externalUsage.label}</span>
        ) : null}
      </div>
    </div>
  );
}

function SourceLine({
  report,
  localStatus,
  localDetail,
}: {
  readonly report: UsageAggregateReport;
  readonly localStatus: UsageAggregateSourceStatus;
  readonly localDetail: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const sources: readonly UsageAggregateSource[] = [
    ...report.sources,
    { id: "localLogs", status: localStatus, detail: localDetail },
  ];
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {sources.map((source) => {
        const accounts =
          source.id === "localLogs"
            ? []
            : report.providers
                .flatMap((provider) => provider.accounts)
                .filter((account) => account.source === source.id);
        const readable = accounts.filter((account) => account.windows.length > 0).length;
        const detail =
          source.id === "localLogs"
            ? localDetail
            : readable > 0 && readable < accounts.length
              ? gt`${{ readable }} / ${{ total: accounts.length }} accounts have quotas`
              : null;
        return (
          <span key={source.id} className="inline-flex items-center gap-1.5">
            <span>{m(SOURCE_MESSAGES[source.id])}</span>
            <StatusChip status={source.status} m={m} />
            {source.reason !== undefined ? (
              <span
                className={
                  source.status === "unavailable" ? "text-destructive" : "text-warning-foreground"
                }
              >
                {reasonLabel(source.reason, m)}
              </span>
            ) : null}
            {detail !== null ? <span className="text-muted-foreground">{detail}</span> : null}
          </span>
        );
      })}
    </div>
  );
}

function SummaryCard({
  icon,
  label,
  value,
  detail,
}: {
  readonly icon: ReactNode;
  readonly label: ReactNode;
  readonly value: ReactNode;
  readonly detail: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-xl border border-border/60 bg-card/60 p-4">
      <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <span className="text-muted-foreground" aria-hidden>
          {icon}
        </span>
        {label}
      </span>
      <span className="text-xl font-semibold text-foreground tabular-nums">{value}</span>
      <span className="text-2xs text-muted-foreground">{detail}</span>
    </div>
  );
}

interface ModelRow {
  readonly key: string;
  readonly model: string;
  readonly providerKey: string;
  readonly providerLabel: string;
  readonly calls: number;
  readonly totalTokens: number;
  readonly costUsd?: number;
  readonly costKnown: boolean;
}

function ModelUsageSection({
  localModels,
  gatewayModels,
}: {
  readonly localModels: readonly ModelRow[];
  readonly gatewayModels: readonly ModelRow[];
}) {
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const [selectedSource, setSelectedSource] = useState<"local" | "gateway" | null>(null);
  const [metric, setMetric] = useState<"tokens" | "cost">("tokens");
  const source =
    selectedSource ??
    (gatewayModels.length > localModels.length
      ? "gateway"
      : localModels.length > 0
        ? "local"
        : "gateway");
  const rows = source === "local" ? localModels : gatewayModels;
  const valueOf = (row: ModelRow) => (metric === "tokens" ? row.totalTokens : (row.costUsd ?? 0));
  const sorted = rows.toSorted((left, right) => valueOf(right) - valueOf(left)).slice(0, 10);
  const peak = sorted.reduce((max, row) => Math.max(max, valueOf(row)), 0);
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-medium text-foreground">
          <T>Model usage</T>
        </h2>
        <div className="flex items-center gap-1.5">
          {localModels.length > 0 && gatewayModels.length > 0 ? (
            <ToggleGroup
              aria-label={gt`Model usage source`}
              variant="segmented"
              value={[source]}
              onValueChange={(next) => {
                const value = next[0];
                if (value === "local" || value === "gateway") setSelectedSource(value);
              }}
            >
              <Toggle value="local">{gt`Local logs`}</Toggle>
              <Toggle value="gateway">{gt`Gateway`}</Toggle>
            </ToggleGroup>
          ) : null}
          <ToggleGroup
            aria-label={gt`Model usage metric`}
            variant="segmented"
            value={[metric]}
            onValueChange={(next) => {
              const value = next[0];
              if (value === "tokens" || value === "cost") setMetric(value);
            }}
          >
            <Toggle value="tokens">{gt`Tokens`}</Toggle>
            <Toggle value="cost">{gt`Cost`}</Toggle>
          </ToggleGroup>
        </div>
      </div>
      {sorted.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          <T>No activity in this window.</T>
        </p>
      ) : (
        <div className="flex flex-col gap-2.5">
          {sorted.map((row) => {
            const value = valueOf(row);
            const width = peak > 0 ? Math.max(1, (value / peak) * 100) : 0;
            return (
              <div key={row.key} className="flex min-w-0 flex-col gap-1">
                <div className="flex min-w-0 items-baseline justify-between gap-3 text-xs">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span
                      aria-hidden
                      className="size-2 shrink-0 rounded-full"
                      style={{ backgroundColor: providerColor(row.providerKey) }}
                    />
                    <span className="truncate text-foreground">{row.model}</span>
                    <span className="shrink-0 text-2xs text-muted-foreground">
                      {row.providerLabel}
                    </span>
                  </span>
                  <span className="shrink-0 text-foreground tabular-nums">
                    {metric === "tokens"
                      ? formatTokens(row.totalTokens)
                      : row.costKnown && row.costUsd !== undefined
                        ? formatUsd(row.costUsd, locale)
                        : m(msg("unpriced"))}
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full"
                    style={{ width: `${width}%`, backgroundColor: providerColor(row.providerKey) }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
interface EnvironmentAggregateState {
  readonly report: UsageAggregateReport | null;
  readonly loading: boolean;
  readonly failed: boolean;
}

export function UsageAggregateSection({
  environments,
  merged,
  days,
  hour12,
  refreshToken,
  onBusyChange,
}: {
  readonly environments: readonly {
    readonly environmentId: EnvironmentId;
    readonly label: string;
  }[];
  readonly merged: MergedUsage;
  readonly days: number;
  readonly hour12: boolean;
  readonly refreshToken: number;
  readonly onBusyChange: (busy: boolean) => void;
}) {
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const now = useClock();
  const presentations = useAtomValue(environmentPresentations.presentationsAtom);
  const requestAggregate = useAtomCommand(serverEnvironment.usageAggregate, {
    reportFailure: false,
  });
  const refreshProviders = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const [states, setStates] = useState<Record<string, EnvironmentAggregateState>>({});
  const environmentKey = environments
    .map((environment) => environment.environmentId)
    .join("\u0000");
  const localModels = merged.models.filter((model) => model.totalTokens > 0 || model.costUsd > 0);
  const localStatus: UsageAggregateSourceStatus = localModels.length === 0 ? "unavailable" : "ok";
  const localDetail =
    localModels.length === 0
      ? m(REASON_MESSAGES.noLocalUsage)
      : m(msg("scanned from provider session files"));

  // oxlint-disable t3code/no-unreasoned-state-sync react/set-state-in-effect react/exhaustive-effect-dependencies -- the effect fetches an external RPC answer keyed by the connected environment set and an explicit refresh token
  useEffect(() => {
    if (environments.length === 0) return;
    let cancelled = false;
    onBusyChange(true);
    void Promise.all(
      environments.map(async (environment) => {
        if (refreshToken > 0) {
          await refreshUsageLimits(
            environment.environmentId,
            () =>
              refreshProviders({
                environmentId: environment.environmentId,
                input: { limitsOnly: true },
              }),
            false,
          );
        }
        const result = await requestAggregate({
          environmentId: environment.environmentId,
          input: {},
        });
        return {
          environmentId: environment.environmentId,
          report: AsyncResult.isSuccess(result) ? result.value : null,
          failed: AsyncResult.isFailure(result),
        };
      }),
    )
      .then((results) => {
        if (cancelled) return;
        setStates((previous) => {
          const next = { ...previous };
          for (const result of results) {
            next[result.environmentId] = {
              report: result.report,
              loading: false,
              failed: result.failed,
            };
          }
          return next;
        });
      })
      .finally(() => {
        if (!cancelled) onBusyChange(false);
      });
    setStates((previous) => {
      const next = { ...previous };
      for (const environment of environments) {
        const held = previous[environment.environmentId];
        next[environment.environmentId] = {
          report: held?.report ?? null,
          loading: held?.report === null,
          failed: false,
        };
      }
      return next;
    });
    return () => {
      cancelled = true;
      onBusyChange(false);
    };
  }, [environmentKey, refreshToken]);
  // oxlint-enable t3code/no-unreasoned-state-sync react/set-state-in-effect react/exhaustive-effect-dependencies

  if (environments.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">{gt`Connect an environment to see quotas.`}</p>
    );
  }

  const reports = environments.flatMap((environment) => {
    const report = states[environment.environmentId]?.report;
    return report === null || report === undefined
      ? []
      : [{ environmentId: environment.environmentId, label: environment.label, report }];
  });
  const allAccounts = reports.flatMap(({ label, report }) =>
    report.providers.flatMap((provider) =>
      provider.accounts.map((account) => ({ environmentLabel: label, provider, account })),
    ),
  );
  const readableAccounts = allAccounts.filter((entry) => entry.account.windows.length > 0);
  const issueAccounts = allAccounts.filter(({ account }) => {
    if (account.windows.length > 0) return false;
    if (account.externalUsage !== undefined) return true;
    return (
      account.reason !== undefined &&
      account.reason !== "noQuotaSource" &&
      account.reason !== "providerUnsupported"
    );
  });
  const unsupportedProviders = reports.flatMap(({ label, report }) =>
    report.providers
      .filter((provider) => provider.accounts.length > 0)
      .filter((provider) => provider.accounts.every((account) => account.windows.length === 0))
      .filter((provider) =>
        provider.accounts.every(
          (account) =>
            account.externalUsage === undefined &&
            (account.reason === undefined ||
              account.reason === "noQuotaSource" ||
              account.reason === "providerUnsupported"),
        ),
      )
      .map((provider) => ({ label, provider })),
  );
  const quotaWindows = readableAccounts.flatMap(({ provider, account }) =>
    account.windows
      .filter((window) => window.secondary !== true && window.resetsAt !== undefined)
      .map((window) => ({ provider, account, window })),
  );
  const activeQuotaWindows = quotaWindows.filter(({ window }) => (usedPercent(window) ?? 0) > 0);
  const nearestReset = (activeQuotaWindows.length > 0 ? activeQuotaWindows : quotaWindows).toSorted(
    (left, right) => Date.parse(left.window.resetsAt!) - Date.parse(right.window.resetsAt!),
  )[0];
  const nearestResetDuration =
    nearestReset === undefined ? null : resetDuration(nearestReset.window.resetsAt, now);
  const unpricedShare = formatPercent(merged.costQuality.unpricedShare, undefined, locale);
  const gatewayCost = reports.reduce(
    (total, { report }) =>
      total +
      report.providers.reduce(
        (sum, provider) => sum + (provider.usage?.costKnown ? (provider.usage.costUsd ?? 0) : 0),
        0,
      ),
    0,
  );
  const displayCost = merged.costUsd > 0 ? merged.costUsd : gatewayCost;
  const costDetail =
    merged.costUsd > 0 ? (
      <>
        <T>API estimate</T>
        {` · ${gt`${plural(
          { count: merged.sessions },
          {
            one: part`${{ formatted: formatCount(merged.sessions, locale) }} session`,
            other: part`${{ formatted: formatCount(merged.sessions, locale) }} sessions`,
          },
        )}`}`}
        {merged.costQuality.unpricedShare > 0
          ? ` · ${gt`${{ share: unpricedShare }} unpriced`}`
          : null}
      </>
    ) : gatewayCost > 0 ? (
      <T>Gateway estimate</T>
    ) : (
      <T>API estimate</T>
    );
  const localRows: ModelRow[] = localModels.map((model) => ({
    key: `local:${model.provider}:${model.model}`,
    model: model.model,
    providerKey: model.provider,
    providerLabel: providerName(model.provider, model.provider),
    calls: model.records,
    totalTokens: model.totalTokens,
    costUsd: model.costUsd,
    costKnown: !isModelCostUnknown(model),
  }));
  const gatewayRows: ModelRow[] = reports.flatMap(({ label, report }) =>
    report.providers.flatMap((provider) =>
      provider.models.map((model) => ({
        key: `gateway:${label}:${provider.key}:${model.model}`,
        model: model.model,
        providerKey: provider.key,
        providerLabel: provider.label,
        calls: model.calls,
        totalTokens: model.totalTokens,
        ...(model.costUsd !== undefined ? { costUsd: model.costUsd } : {}),
        costKnown: model.costKnown,
      })),
    ),
  );
  return (
    <div className="flex flex-col gap-6">
      <section aria-label={gt`Cost summary`} className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <SummaryCard
          icon={<CircleDollarSignIcon className="size-3.5" />}
          label={<T>Estimated cost</T>}
          value={formatUsd(displayCost, locale)}
          detail={costDetail}
        />
        <SummaryCard
          icon={<BotIcon className="size-3.5" />}
          label={<T>Processed tokens</T>}
          value={formatTokens(merged.totalTokens)}
          detail={gt`${{ tokens: formatTokens(merged.cachedInputTokens) }} cached input`}
        />
        <SummaryCard
          icon={<PiggyBankIcon className="size-3.5" />}
          label={<T>Cache savings</T>}
          value={formatUsd(merged.costQuality.cacheSavingsUsd, locale)}
          detail={<T>Saved by cached input</T>}
        />
        <SummaryCard
          icon={<Clock3Icon className="size-3.5" />}
          label={<T>Next quota reset</T>}
          value={
            nearestResetDuration === null
              ? "-"
              : nearestResetDuration === 0
                ? gt`Resets now`
                : formatDuration(nearestResetDuration, m)
          }
          detail={
            nearestReset === undefined ? (
              <T>No reset time reported</T>
            ) : (
              gt`${{ window: nearestReset.window.label }} · ${{ provider: nearestReset.provider.label }}`
            )
          }
        />
      </section>

      <ModelUsageSection localModels={localRows} gatewayModels={gatewayRows} />

      {reports.map(({ environmentId, label, report }) => {
        const state = states[environmentId];
        const presentation = presentations.get(environmentId);
        return (
          <section key={environmentId} className="flex flex-col gap-4">
            <div className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-center gap-2 text-sm font-medium text-foreground">
                <span>{label}</span>
                <span className="text-xs font-normal text-muted-foreground">
                  {gt`${{ count: report.providers.length }} provider groups`}
                </span>
              </div>
              <SourceLine report={report} localStatus={localStatus} localDetail={localDetail} />
            </div>
            {state?.failed || report.providers.length === 0 ? (
              <p className="flex items-start gap-1.5 text-xs text-destructive">
                <CircleAlertIcon className="mt-px size-3.5 shrink-0" aria-hidden />
                <span>{reasonLabel("environmentUnavailable", m)}</span>
              </p>
            ) : report.providers.every((provider) =>
                provider.accounts.every((account) => account.windows.length === 0),
              ) ? (
              <p className="text-sm text-muted-foreground">
                {gt`No provider quota sources are configured on this environment.`}
              </p>
            ) : (
              report.providers.map((provider) => (
                <ProviderQuotaSection
                  key={provider.key}
                  provider={provider}
                  hour12={hour12}
                  now={now}
                />
              ))
            )}
            {presentation?.connection.phase !== "connected" ? (
              <p className="text-xs text-destructive">{reasonLabel("environmentUnavailable", m)}</p>
            ) : null}
          </section>
        );
      })}
      {environments.some((environment) => {
        const state = states[environment.environmentId];
        return state === undefined || state.loading;
      }) ? (
        <div className="flex flex-col gap-2">
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-48 w-full" />
        </div>
      ) : null}

      {issueAccounts.length > 0 || unsupportedProviders.length > 0 ? (
        <section className="flex flex-col gap-2.5">
          <div className="flex flex-col gap-0.5">
            <h2 className="text-sm font-medium text-foreground">
              <T>Needs attention</T>
            </h2>
            <p className="text-xs text-muted-foreground">
              <T>
                These sources cannot report quotas. Costs and tokens still come from local session
                logs.
              </T>
            </p>
          </div>
          {issueAccounts.length > 0 ? (
            <div className="grid gap-2 lg:grid-cols-2">
              {issueAccounts.map(({ environmentLabel, provider, account }) => (
                <IssueCard
                  key={account.id}
                  environmentLabel={environmentLabel}
                  provider={provider}
                  account={account}
                  hour12={hour12}
                />
              ))}
            </div>
          ) : null}
          {unsupportedProviders.length > 0 ? (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              <span className="font-medium text-foreground">{gt`No quota API:`}</span>
              {unsupportedProviders.map(({ label, provider }) => (
                <span
                  key={`${label}:${provider.key}`}
                  className="rounded-full border border-border/60 px-2 py-0.5"
                >
                  {provider.label}
                </span>
              ))}
            </div>
          ) : null}
          <p className="text-2xs text-muted-foreground">
            {gt`Last ${{ days }} days · sampled from provider session files and gateway usage.`}
          </p>
        </section>
      ) : null}

      {environments.map((environment) =>
        states[environment.environmentId]?.failed ? (
          <p key={environment.environmentId} className="text-xs text-destructive">
            {gt`${{ environment: environment.label }}: ${{ reason: reasonLabel("environmentUnavailable", m) }}`}
          </p>
        ) : null,
      )}
    </div>
  );
}
