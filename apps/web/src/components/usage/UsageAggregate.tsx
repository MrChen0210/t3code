import type {
  EnvironmentId,
  UsageAggregateAccount,
  UsageAggregateProvider,
  UsageAggregateReason,
  UsageAggregateReport,
  UsageAggregateSourceStatus,
  UsageAggregateWindow,
  UsageProviderKind,
} from "@t3tools/contracts";
import { useAtomCommand } from "~/state/use-atom-command";
import { useAtomValue } from "@effect/atom-react";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { msg, useGT, useLocale, useMessages } from "gt-react";
import { useEffect, useState } from "react";
import { CircleAlertIcon } from "lucide-react";

import {
  formatCount,
  formatDateTimeShort,
  formatPercent,
  formatTokens,
  formatUsd,
} from "@t3tools/shared/usageFormat";
import { isModelCostUnknown, type MergedUsage, type ModelTotals } from "@t3tools/shared/usageMerge";
import { refreshUsageLimits } from "@t3tools/client-runtime/state/usage";

import { serverEnvironment } from "../../state/server";
import { environmentPresentations } from "../../state/presentation";
import { Skeleton } from "../ui/skeleton";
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

function usedText(
  window: UsageAggregateWindow,
  locale: string,
  m: ReturnType<typeof useMessages>,
): string {
  const unit = unitLabel(window.unit, m);
  if (window.usedAmount !== undefined) {
    const amount = `${formatAmount(window.usedAmount, locale)}${unit ? ` ${unit}` : ""}`;
    return window.usedPercent === undefined
      ? amount
      : `${formatPercent(window.usedPercent / 100, 1, locale)} · ${amount}`;
  }
  return window.usedPercent === undefined
    ? "-"
    : formatPercent(window.usedPercent / 100, 1, locale);
}

function remainingText(
  window: UsageAggregateWindow,
  locale: string,
  m: ReturnType<typeof useMessages>,
): string {
  const unit = unitLabel(window.unit, m);
  if (window.remainingAmount !== undefined) {
    const amount = `${formatAmount(window.remainingAmount, locale)}${unit ? ` ${unit}` : ""}`;
    return window.remainingPercent === undefined
      ? amount
      : `${formatPercent(window.remainingPercent / 100, 1, locale)} · ${amount}`;
  }
  return window.remainingPercent === undefined
    ? "-"
    : formatPercent(window.remainingPercent / 100, 1, locale);
}

function WindowRows({
  account,
  hour12,
}: {
  readonly account: UsageAggregateAccount;
  readonly hour12: boolean;
}) {
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  if (account.windows.length === 0) return null;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[34rem] border-collapse text-xs">
        <thead>
          <tr className="text-left text-muted-foreground">
            <th className="py-1.5 pe-3 font-medium">{gt`Window`}</th>
            <th className="py-1.5 pe-3 font-medium">{gt`Used`}</th>
            <th className="py-1.5 pe-3 font-medium">{gt`Remaining`}</th>
            <th className="py-1.5 font-medium">{gt`Resets`}</th>
          </tr>
        </thead>
        <tbody>
          {account.windows.map((window) => (
            <tr
              key={window.id}
              className={`border-t border-border/40 align-top ${window.secondary ? "text-muted-foreground" : "text-foreground"}`}
            >
              <td className="py-1.5 pe-3">
                <span className="inline-flex items-center gap-1.5">
                  <span>{window.label}</span>
                  {window.secondary ? (
                    <span className="rounded-full border border-border/60 px-1.5 py-px text-3xs">
                      {gt`detail`}
                    </span>
                  ) : null}
                </span>
              </td>
              <td className="py-1.5 pe-3 tabular-nums">{usedText(window, locale, m)}</td>
              <td className="py-1.5 pe-3 tabular-nums">
                <span className="inline-flex items-center gap-1.5">
                  <span>{remainingText(window, locale, m)}</span>
                  {window.note === "staleWindow" ? (
                    <span className="text-3xs text-warning-foreground">{gt`not read`}</span>
                  ) : null}
                </span>
              </td>
              <td className="py-1.5 tabular-nums text-muted-foreground">
                {window.resetsAt === undefined
                  ? "-"
                  : formatDateTimeShort(window.resetsAt, undefined, hour12, locale)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AccountCard({
  account,
  hour12,
}: {
  readonly account: UsageAggregateAccount;
  readonly hour12: boolean;
}) {
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const reason = reasonLabel(account.reason, m);
  return (
    <div className="rounded-lg border border-border/60 bg-background/40 p-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-xs font-medium text-foreground">{account.label}</span>
        {account.plan ? (
          <span className="text-xs text-muted-foreground">{account.plan}</span>
        ) : null}
        <span className="rounded-full border border-border/60 px-2 py-0.5 text-3xs text-muted-foreground">
          {m(SOURCE_MESSAGES[account.source])}
        </span>
        {account.checkedAt ? (
          <span className="ms-auto text-3xs text-muted-foreground tabular-nums">
            {gt`read ${{ time: formatDateTimeShort(account.checkedAt, undefined, hour12, locale) }}`}
          </span>
        ) : null}
      </div>
      {reason ? (
        <p
          className={`mt-2 flex items-start gap-1.5 text-xs ${
            account.reason === "readDeferred" || account.reason === "staleWindow"
              ? "text-warning-foreground"
              : "text-destructive"
          }`}
        >
          <CircleAlertIcon className="mt-px size-3.5 shrink-0" aria-hidden />
          <span>{reason}</span>
        </p>
      ) : null}
      <div className="mt-2">
        <WindowRows account={account} hour12={hour12} />
      </div>
      {account.windows.length === 0 && reason === null ? (
        <p className="mt-2 text-xs text-muted-foreground">{gt`No quota windows reported.`}</p>
      ) : null}
    </div>
  );
}

function ProviderCard({
  provider,
  hour12,
}: {
  readonly provider: UsageAggregateProvider;
  readonly hour12: boolean;
}) {
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const reason = reasonLabel(provider.quotaReason, m);
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border/60 bg-card/60 p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <h3 className="text-sm font-medium text-foreground">{provider.label}</h3>
        <StatusChip status={provider.quotaStatus} m={m} />
        {provider.usage ? (
          <span className="ms-auto text-xs text-muted-foreground tabular-nums">
            {gt`${{ calls: formatCount(provider.usage.calls, locale) }} calls · ${{ tokens: formatTokens(provider.usage.totalTokens) }} tokens`}
            {provider.usage.costUsd !== undefined && provider.usage.costKnown
              ? ` · ${formatUsd(provider.usage.costUsd, locale)}`
              : null}
          </span>
        ) : null}
      </div>
      {provider.quotaStatus === "unavailable" && reason ? (
        <p className="flex items-start gap-1.5 text-xs text-destructive">
          <CircleAlertIcon className="mt-px size-3.5 shrink-0" aria-hidden />
          <span>{reason}</span>
        </p>
      ) : null}
      {provider.accounts.length > 0 ? (
        <div className="grid gap-2">
          {provider.accounts.map((account) => (
            <AccountCard key={account.id} account={account} hour12={hour12} />
          ))}
        </div>
      ) : null}
      {provider.models.length > 0 ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[38rem] border-collapse text-xs">
            <thead>
              <tr className="text-left text-muted-foreground">
                <th className="py-1.5 pe-3 font-medium">{gt`Model`}</th>
                <th className="py-1.5 pe-3 font-medium">{gt`Source`}</th>
                <th className="py-1.5 pe-3 text-right font-medium">{gt`Calls`}</th>
                <th className="py-1.5 pe-3 text-right font-medium">{gt`Input`}</th>
                <th className="py-1.5 pe-3 text-right font-medium">{gt`Output`}</th>
                <th className="py-1.5 pe-3 text-right font-medium">{gt`Cache reads`}</th>
                <th className="py-1.5 text-right font-medium">{gt`Cost`}</th>
              </tr>
            </thead>
            <tbody>
              {provider.models.map((model) => (
                <tr key={`${model.source}:${model.model}`} className="border-t border-border/40">
                  <td className="py-1.5 pe-3 text-foreground">{model.model}</td>
                  <td className="py-1.5 pe-3 text-muted-foreground">
                    {m(SOURCE_MESSAGES[model.source])}
                  </td>
                  <td className="py-1.5 pe-3 text-right tabular-nums">
                    {formatCount(model.calls, locale)}
                  </td>
                  <td className="py-1.5 pe-3 text-right tabular-nums">
                    {formatTokens(model.inputTokens)}
                  </td>
                  <td className="py-1.5 pe-3 text-right tabular-nums">
                    {formatTokens(model.outputTokens)}
                  </td>
                  <td className="py-1.5 pe-3 text-right tabular-nums">
                    {formatTokens(model.cacheReadTokens)}
                  </td>
                  <td className="py-1.5 text-right tabular-nums">
                    {model.costKnown && model.costUsd !== undefined
                      ? formatUsd(model.costUsd, locale)
                      : gt`unpriced`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

function SourceSummary({
  report,
  environmentLabel,
  localStatus,
  localDetail,
}: {
  readonly report: UsageAggregateReport;
  readonly environmentLabel: string;
  readonly localStatus: UsageAggregateSourceStatus;
  readonly localDetail: string;
}) {
  const gt = useGT();
  const m = useMessages();
  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
      <span className="font-medium text-foreground">{environmentLabel}</span>
      {report.sources.map((source) => (
        <span key={source.id} className="inline-flex items-center gap-1.5">
          <span>{m(SOURCE_MESSAGES[source.id])}</span>
          <StatusChip status={source.status} m={m} />
          {source.reason ? (
            <span
              className={
                source.status === "unavailable" ? "text-destructive" : "text-warning-foreground"
              }
            >
              {reasonLabel(source.reason, m)}
            </span>
          ) : null}
        </span>
      ))}
      <span className="inline-flex items-center gap-1.5">
        <span>{gt`Local session logs`}</span>
        <StatusChip status={localStatus} m={m} />
        <span
          className={localStatus === "unavailable" ? "text-destructive" : "text-muted-foreground"}
        >
          {localDetail}
        </span>
      </span>
    </div>
  );
}

function LocalUsageSection({
  merged,
  days,
}: {
  readonly merged: MergedUsage;
  readonly days: number;
}) {
  const gt = useGT();
  const locale = useLocale();
  const m = useMessages();
  const models = merged.models.filter((model) => model.totalTokens > 0 || model.costUsd > 0);
  const groups = new Map<UsageProviderKind, ModelTotals[]>();
  for (const model of models) {
    const group = groups.get(model.provider);
    if (group === undefined) groups.set(model.provider, [model]);
    else group.push(model);
  }
  const status: UsageAggregateSourceStatus = models.length === 0 ? "unavailable" : "ok";
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-border/60 bg-card/60 p-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <h3 className="text-sm font-medium text-foreground">{gt`Local session logs`}</h3>
        <StatusChip status={status} m={m} />
        <span className="text-xs text-muted-foreground">
          {gt`Last ${{ days }} days · scanned from provider session files`}
        </span>
        {models.length > 0 ? (
          <span className="ms-auto text-xs text-muted-foreground tabular-nums">
            {gt`${{ tokens: formatTokens(merged.totalTokens) }} tokens`}
            {merged.costQuality.unpricedShare === 0
              ? ` · ${formatUsd(merged.costUsd, locale)}`
              : ` · ${m(msg("unpriced"))}`}
            {` · ${m(msg("API estimate"))}`}
          </span>
        ) : null}
      </div>
      {models.length === 0 ? (
        <p className="flex items-start gap-1.5 text-xs text-destructive">
          <CircleAlertIcon className="mt-px size-3.5 shrink-0" aria-hidden />
          <span>{reasonLabel("noLocalUsage", m)}</span>
        </p>
      ) : (
        [...groups.entries()].map(([provider, providerModels]) => (
          <div key={provider} className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-medium text-foreground">
                {PROVIDER_PRESENTATION[provider]?.label ?? provider}
              </span>
              <span className="rounded-full border border-border/60 px-2 py-0.5 text-3xs text-muted-foreground">
                {m(SOURCE_MESSAGES.localLogs)}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[34rem] border-collapse text-xs">
                <thead>
                  <tr className="text-left text-muted-foreground">
                    <th className="py-1.5 pe-3 font-medium">{gt`Model`}</th>
                    <th className="py-1.5 pe-3 text-right font-medium">{gt`Calls`}</th>
                    <th className="py-1.5 pe-3 text-right font-medium">{gt`Tokens`}</th>
                    <th className="py-1.5 text-right font-medium">{gt`Cost`}</th>
                  </tr>
                </thead>
                <tbody>
                  {providerModels.map((model) => (
                    <tr key={model.model} className="border-t border-border/40">
                      <td className="py-1.5 pe-3 text-foreground">{model.model}</td>
                      <td className="py-1.5 pe-3 text-right tabular-nums">
                        {formatCount(model.records, locale)}
                      </td>
                      <td className="py-1.5 pe-3 text-right tabular-nums">
                        {formatTokens(model.totalTokens)}
                      </td>
                      <td className="py-1.5 text-right tabular-nums">
                        {isModelCostUnknown(model)
                          ? gt`unpriced`
                          : formatUsd(model.costUsd, locale)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))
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
  const m = useMessages();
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

  return (
    <div className="flex flex-col gap-6">
      {environments.map((environment) => {
        const state = states[environment.environmentId];
        const presentation = presentations.get(environment.environmentId);
        return (
          <div key={environment.environmentId} className="flex flex-col gap-3">
            <SourceSummary
              report={
                state?.report ?? {
                  contractVersion: 1,
                  readAt: "",
                  sources: [],
                  providers: [],
                }
              }
              environmentLabel={environment.label}
              localStatus={localStatus}
              localDetail={localDetail}
            />
            {state === undefined || state.loading ? (
              <div className="flex flex-col gap-2">
                <Skeleton className="h-24 w-full" />
                <Skeleton className="h-24 w-full" />
              </div>
            ) : state.failed || state.report === null ? (
              <p className="flex items-start gap-1.5 text-xs text-destructive">
                <CircleAlertIcon className="mt-px size-3.5 shrink-0" aria-hidden />
                <span>{reasonLabel("environmentUnavailable", m)}</span>
              </p>
            ) : state.report.providers.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {gt`No provider quota sources are configured on this environment.`}
              </p>
            ) : (
              state.report.providers.map((provider) => (
                <ProviderCard key={provider.key} provider={provider} hour12={hour12} />
              ))
            )}
            {presentation?.connection.phase !== "connected" ? (
              <p className="text-xs text-destructive">{reasonLabel("environmentUnavailable", m)}</p>
            ) : null}
          </div>
        );
      })}
      <LocalUsageSection merged={merged} days={days} />
    </div>
  );
}
