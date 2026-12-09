import {
  AuthProvidersManageScope,
  type EnvironmentId,
  type MuseActivityEntry,
  type MuseControllerFailureKind,
  type MuseControllerStatus,
} from "@t3tools/contracts";
import { useEffect, useState } from "react";
import { T, useGT } from "gt-react";

import { useStableCallback } from "~/hooks/useStableCallback";
import { useAtomCommand } from "~/state/use-atom-command";
import { serverEnvironment } from "~/state/server";
import { readEnvironmentScope } from "~/state/session";

import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Input } from "../ui/input";

/**
 * The Muse controller is a private HTTP entrypoint the cloud Muse personal assistant drives.
 * It never appears as a model provider, so it lives beside the publishing channels, not in
 * the providers list. Full access here can launch, read, continue, switch an idle thread's
 * model in place and interrupt threads; it cannot run arbitrary shell, files or URLs.
 */
export function MuseControllerCard({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const statusCommand = useAtomCommand(serverEnvironment.museStatus, { reportFailure: false });
  const configureCommand = useAtomCommand(serverEnvironment.museConfigure, {
    reportFailure: false,
  });
  const activityCommand = useAtomCommand(serverEnvironment.museActivity, {
    reportFailure: false,
  });
  const canManage = readEnvironmentScope(environmentId, AuthProvidersManageScope);

  const [status, setStatus] = useState<MuseControllerStatus | null>(null);
  const [activity, setActivity] = useState<ReadonlyArray<MuseActivityEntry>>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [keyInput, setKeyInput] = useState("");

  async function refreshStatus() {
    const result = await statusCommand({ environmentId, input: {} });
    if (result?._tag === "Success") {
      setStatus(result.value);
      setError(result.value.error ?? null);
    } else {
      setError(gt`Could not read the Muse controller status.`);
    }
  }
  const refreshStatusStable = useStableCallback(refreshStatus);

  async function refreshActivity() {
    const result = await activityCommand({
      environmentId,
      input: { limit: 20 },
    });
    if (result?._tag === "Success") setActivity(result.value.entries);
  }
  const refreshActivityStable = useStableCallback(refreshActivity);

  // Poll the real listener health, so a socket that died after enabling does not stay green.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the settings card's timer in step with the host controller while mounted
  useEffect(() => {
    void refreshStatusStable();
    void refreshActivityStable();
    const timer = window.setInterval(() => {
      void refreshStatusStable();
      void refreshActivityStable();
    }, 10_000);
    return () => window.clearInterval(timer);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- refreshes the host controller for this environment
  }, [environmentId, refreshActivityStable, refreshStatusStable]);

  async function configure(input: { readonly enabled: boolean; readonly publicKeyX?: string }) {
    setBusy(true);
    setError(null);
    const result = await configureCommand({ environmentId, input });
    setBusy(false);
    if (result?._tag === "Success") {
      setStatus(result.value);
      if (result.value.error) setError(result.value.error);
      if (result.value.enabled) setKeyInput("");
    } else {
      setError(gt`Could not update the Muse controller.`);
    }
  }

  const enabled = status?.enabled === true;
  const failureKindLabel = (kind: MuseControllerFailureKind | undefined): string | null => {
    switch (kind) {
      case "notReached":
        return gt`Request did not reach the controller`;
      case "signature":
        return gt`Signature check failed`;
      case "portInUse":
        return gt`Port already in use`;
      case "addressChanged":
        return gt`Tailscale address changed`;
      case "binding":
        return gt`Listener bind failed`;
      case "request":
        return gt`Request rejected`;
      case "internal":
        return gt`Controller internal error`;
      default:
        return null;
    }
  };

  const activityActionLabel = (entry: MuseActivityEntry): string => {
    switch (entry.action) {
      case "thread.create":
        return gt`Created a thread`;
      case "thread.delete":
        return gt`Deleted a thread`;
      case "thread.archive":
        return gt`Archived a thread`;
      case "thread.unarchive":
        return gt`Restored an archived thread`;
      case "thread.restore":
        return gt`Restored a thread`;
      case "thread.rename":
        return gt`Renamed a thread`;
      case "thread.message":
        return gt`Sent a task`;
      case "thread.switch-model":
        return gt`Switched models`;
      case "thread.interrupt":
        return gt`Interrupted a run`;
    }
  };
  const activityModelLabel = (entry: MuseActivityEntry): string | null => {
    if (entry.modelSelection === undefined) return null;
    const options = entry.modelSelection.options ?? [];
    const reasoning = options.find((option) => option.id === "reasoningEffort");
    return reasoning === undefined
      ? entry.modelSelection.model
      : `${entry.modelSelection.model} ? ${String(reasoning.value)}`;
  };

  return (
    <section aria-labelledby="muse-controller-heading" className="space-y-3">
      <div className="space-y-1">
        <h2 id="muse-controller-heading" className="text-sm font-medium">
          <T>Muse controller</T>
        </h2>
        <p className="text-xs text-muted-foreground">
          <T>
            A private Tailscale-only HTTP entrypoint for the cloud Muse personal assistant. It can
            create, read, continue, switch an idle thread's model in place, and interrupt threads;
            it never appears as a model provider.
          </T>
        </p>
      </div>
      <div
        data-testid="muse-controller-card"
        data-muse-enabled={status === null ? "loading" : String(enabled)}
        data-muse-listening={status === null ? "loading" : String(status.listening)}
        className="rounded-lg border border-border/70 px-3 py-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-medium">
              <T>Muse personal assistant</T>
            </p>
            <Badge size="sm" variant={enabled ? "secondary" : "outline"}>
              {status === null ? (
                <T>Checking</T>
              ) : !enabled ? (
                <T>Disabled</T>
              ) : status.listening ? (
                <T>Listening</T>
              ) : (
                <T>Not listening</T>
              )}
            </Badge>
            {enabled ? (
              <Badge
                size="sm"
                variant={
                  status.listening
                    ? status.reachable === false
                      ? "warning"
                      : status.reachable === true
                        ? "success"
                        : "outline"
                    : "outline"
                }
              >
                {status.listening ? (
                  status.reachable === false ? (
                    <T>Unreachable</T>
                  ) : status.reachable === true ? (
                    <T>Reachable</T>
                  ) : (
                    <T>Awaiting self-check</T>
                  )
                ) : (
                  <T>Offline</T>
                )}
              </Badge>
            ) : null}
            <Badge size="sm" variant="secondary">
              <T>Full access</T>
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            <T>Binds only a Tailscale 100.64.0.0/10 address</T>
          </p>
        </div>
        <dl className="mt-2 grid gap-1 text-xs text-muted-foreground sm:grid-cols-2">
          <div className="flex min-w-0 gap-2">
            <dt>
              <T>Address</T>
            </dt>
            <dd data-testid="muse-address" className="truncate">
              {status?.address ? `${status.address}:${status.port}` : gt`Not listening`}
            </dd>
          </div>
          <div className="flex gap-2">
            <dt>
              <T>Port</T>
            </dt>
            <dd data-testid="muse-port">{status?.port ?? 3426}</dd>
          </div>
          <div className="flex min-w-0 gap-2 sm:col-span-2">
            <dt>
              <T>Public key fingerprint</T>
            </dt>
            <dd data-testid="muse-fingerprint" className="min-w-0 break-all font-mono">
              {status?.publicKeyFingerprint ?? gt`Unknown`}
            </dd>
          </div>
          <div className="flex gap-2">
            <dt>
              <T>Last call</T>
            </dt>
            <dd>{status?.lastCallAt ?? gt`Never`}</dd>
          </div>
          <div className="flex gap-2">
            <dt>
              <T>Last successful call</T>
            </dt>
            <dd data-testid="muse-last-success">{status?.lastSuccessAt ?? gt`Never`}</dd>
          </div>
          <div className="flex gap-2">
            <dt>
              <T>Last failed call</T>
            </dt>
            <dd data-testid="muse-last-failure">{status?.lastFailureAt ?? gt`Never`}</dd>
          </div>
          {status?.lastFailureKind ? (
            <div className="flex min-w-0 gap-2 sm:col-span-2">
              <dt>
                <T>Last failure reason</T>
              </dt>
              <dd data-testid="muse-last-failure-kind" className="min-w-0">
                {failureKindLabel(status.lastFailureKind) ?? status.lastFailureKind}
                {status.lastFailureMessage ? `：${status.lastFailureMessage}` : null}
              </dd>
            </div>
          ) : null}
          <div className="flex gap-2">
            <dt>
              <T>Self-check</T>
            </dt>
            <dd data-testid="muse-health">
              {status?.listening
                ? status.reachable === false
                  ? gt`Unreachable`
                  : status.reachable === true
                    ? gt`Reachable`
                    : gt`Awaiting self-check`
                : gt`Not listening`}
              {status?.healthCheckedAt ? ` · ${status.healthCheckedAt}` : null}
            </dd>
          </div>
        </dl>
        {status?.addressChangedFrom ? (
          <p role="status" className="mt-2 text-xs text-warning-foreground">
            {gt`The Tailscale address changed from ${status.addressChangedFrom} to ${status.address ?? "?"}; the controller rebound automatically.`}
          </p>
        ) : null}
        {status?.portChangedFrom !== undefined ? (
          <p role="status" className="mt-2 text-xs text-warning-foreground">
            {gt`The port changed from ${status.portChangedFrom} to ${status.port}. Update Muse's target address before retrying.`}
          </p>
        ) : null}
        {status?.healthError ? (
          <p role="alert" className="mt-2 text-xs text-destructive">
            {status.healthError}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="mt-2 text-xs text-destructive">
            {error.includes("No Tailscale")
              ? gt`No Tailscale private IPv4 address was found; refusing to bind a non-Tailscale address.`
              : error.toLowerCase().includes("eaddrinuse") ||
                  error.toLowerCase().includes("address already in use")
                ? gt`Port 3426 is already in use.`
                : gt`Muse controller failed to start: ${{ message: error }}`}
          </p>
        ) : null}
        <p className="mt-2 text-2xs leading-relaxed text-muted-foreground">
          <T>
            If Muse reports an empty response while this card says Listening, check that the Muse
            client opens a Tailscale CONNECT tunnel before sending the request. Sending the full URL
            straight to the proxy can return an empty response without reaching T3.
          </T>
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button
            size="sm"
            variant={enabled ? "destructive" : "default"}
            disabled={!canManage || busy}
            aria-label={enabled ? gt`Disable the Muse controller` : gt`Enable the Muse controller`}
            onClick={() => void configure({ enabled: !enabled })}
          >
            {busy ? <T>Working…</T> : enabled ? <T>Disable</T> : <T>Enable</T>}
          </Button>
          {enabled && !status?.listening ? (
            <Button
              size="sm"
              variant="outline"
              disabled={!canManage || busy}
              onClick={() => void configure({ enabled: true })}
            >
              <T>Retry start</T>
            </Button>
          ) : null}
          <Button
            size="sm"
            variant="ghost-muted"
            disabled={busy}
            onClick={() => void refreshStatus()}
          >
            <T>Check again</T>
          </Button>
        </div>
        <details className="mt-3 rounded-md border border-border/70 px-3 py-2">
          <summary className="cursor-pointer text-xs font-medium">
            <T>Rotate public key</T>
          </summary>
          <div className="mt-2 space-y-2 text-xs text-muted-foreground">
            <p>
              <T>
                Rotate only when the Muse private key changes. The private key never reaches T3;
                paste the matching Ed25519 public key (the base64url "x" coordinate).
              </T>
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                aria-label={gt`New Ed25519 public key`}
                className="min-w-0 flex-1"
                placeholder={gt`Base64url public key (x)`}
                value={keyInput}
                disabled={!canManage || busy}
                onChange={(event) => setKeyInput(event.target.value)}
              />
              <Button
                size="sm"
                variant="outline"
                disabled={!canManage || busy || keyInput.trim().length === 0}
                onClick={() => void configure({ enabled, publicKeyX: keyInput.trim() })}
              >
                <T>Save key</T>
              </Button>
            </div>
          </div>
        </details>
        <div className="mt-4 border-t border-border/70 pt-3" data-testid="muse-activity-section">
          <p className="text-xs font-medium">
            <T>Recent operations</T>
          </p>
          {activity.length === 0 ? (
            <p className="mt-1 text-xs text-muted-foreground">
              <T>No operations recorded yet.</T>
            </p>
          ) : (
            <ul data-testid="muse-activity" className="mt-2 space-y-2">
              {activity.map((entry) => {
                const model = activityModelLabel(entry);
                return (
                  <li
                    key={entry.id}
                    className="flex items-start justify-between gap-3 rounded-md border border-border/60 px-2 py-1.5"
                  >
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium">{entry.threadTitle}</p>
                      <p className="text-2xs text-muted-foreground">
                        {activityActionLabel(entry)}
                        {model === null ? null : ` · ${model}`}
                        {entry.detail === undefined ? null : ` · ${entry.detail}`}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <Badge size="sm" variant={entry.source === "muse" ? "info" : "outline"}>
                        {entry.source === "muse" ? <T>Muse controller</T> : <T>User</T>}
                      </Badge>
                      <time dateTime={entry.at} className="text-3xs text-muted-foreground">
                        {entry.at.replace("T", " ").slice(0, 19)}
                      </time>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
