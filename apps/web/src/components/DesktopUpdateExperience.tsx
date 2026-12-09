import { CircleAlertIcon, CircleCheckIcon, DownloadIcon, RotateCwIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { useGT } from "gt-react";

import { m } from "../i18n/messages";
import { useDesktopUpdateState } from "../state/desktopUpdate";
import { ensureLocalApi } from "../localApi";
import { toastManager, stackedThreadToast } from "./ui/toast";
import { downloadLocalUpdate, installLocalUpdate } from "./sidebar/SidebarUpdatePill";
import {
  formatBytes,
  formatSpeed,
  getDesktopUpdateDownloadProgress,
  getDesktopUpdateInstallConfirmationMessage,
  getDesktopUpdateRetryAction,
  getDesktopUpdateDownloadedVersion,
  getDesktopUpdateReleaseUrl,
  isDesktopUpdateChecksumError,
} from "./desktopUpdate.logic";
import { openDesktopUpdateReleaseNotes } from "./desktopUpdate.toast";

function reportUpdateError(title: string, description: string): void {
  toastManager.add(stackedThreadToast({ type: "error", title, description }));
}

export function DesktopUpdateExperience() {
  const state = useDesktopUpdateState();
  const gt = useGT();
  const [dismissedVersion, setDismissedVersion] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const version = state ? getDesktopUpdateDownloadedVersion(state) : null;
  const progress = state ? getDesktopUpdateDownloadProgress(state) : null;
  const retryAction = state ? getDesktopUpdateRetryAction(state) : "none";

  if (!state || !progress) return null;
  if (dismissedVersion !== null && dismissedVersion === version) return null;

  const visibleStatus =
    state.status === "available" ||
    state.status === "downloading" ||
    state.status === "downloaded" ||
    (state.status === "error" && (version !== null || state.errorContext !== null));
  if (!visibleStatus) return null;

  const bridge = typeof window === "undefined" ? undefined : window.desktopBridge;
  if (!bridge) return null;

  const releaseNote =
    state.releaseNotes.find((note) => note.version === version) ?? state.releaseNotes[0];
  const releaseUrl = version ? getDesktopUpdateReleaseUrl(version) : null;
  const showProgress = state.status === "downloading";
  const showAvailable = state.status === "available";
  const showDownloaded = state.status === "downloaded";
  const showError = state.status === "error";
  const downloadMode = progress.mode;
  const fullSizeBytes = progress.fullSizeBytes;

  const run = async (operation: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    try {
      await operation();
    } finally {
      setBusy(false);
    }
  };

  const handleCheck = () =>
    run(async () => {
      if (typeof bridge.checkForUpdate !== "function") return;
      const result = await bridge.checkForUpdate();
      if (!result.checked) {
        reportUpdateError(
          gt`Could not check for updates`,
          result.state.message ?? gt`Automatic updates are not available in this build.`,
        );
      } else if (result.state.status === "up-to-date") {
        toastManager.add(
          stackedThreadToast({
            type: "success",
            title: gt`You're up to date`,
            description: gt`Current version is the newest available.`,
          }),
        );
      }
    });

  const handleDownload = () =>
    run(async () => {
      const result = await downloadLocalUpdate(bridge, { notifyDownloaded: true });
      if (!result) reportUpdateError(gt`Could not download update`, gt`Please retry later.`);
    });

  const handleCancel = () =>
    run(async () => {
      await bridge.cancelUpdateDownload();
      toastManager.add(
        stackedThreadToast({
          type: "info",
          title: gt`Download cancelled`,
          description: gt`The update stays available for later.`,
        }),
      );
    });

  const handleInstall = () =>
    run(async () => {
      const confirmed = await ensureLocalApi().dialogs.confirm(
        getDesktopUpdateInstallConfirmationMessage(state, m),
        { initialFocus: "confirm" },
      );
      if (!confirmed) return;
      const installed = await installLocalUpdate(bridge);
      if (!installed)
        reportUpdateError(gt`Could not install update`, gt`Please retry from the update panel.`);
    });

  const handleRetry = () => {
    switch (retryAction) {
      case "check":
        return void handleCheck();
      case "download":
        return void handleDownload();
      case "install":
        return void handleInstall();
      default:
        return;
    }
  };

  return (
    <section
      aria-label={gt`Update experience`}
      className="pointer-events-auto fixed bottom-4 right-4 z-[80] w-[min(24rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-border bg-popover text-popover-foreground shadow-xl"
    >
      <header className="flex items-start gap-3 border-b border-border/70 px-4 py-3">
        <div className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-primary/10 text-primary">
          {showDownloaded ? (
            <CircleCheckIcon className="size-4" />
          ) : showError ? (
            <CircleAlertIcon className="size-4" />
          ) : showProgress ? (
            <RotateCwIcon className="size-4 animate-spin" />
          ) : (
            <DownloadIcon className="size-4" />
          )}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold">
              {showDownloaded
                ? gt`Update ready to install`
                : showError
                  ? gt`Update failed`
                  : showProgress
                    ? gt`Downloading update`
                    : gt`Update available`}
            </h2>
            {downloadMode ? (
              <span className="rounded-full border border-border px-2 py-0.5 text-3xs text-muted-foreground">
                {downloadMode === "differential" ? gt`Differential update` : gt`Full update`}
              </span>
            ) : null}
          </div>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {version ? `v${version}` : ""}
            {state.currentVersion ? ` · ${state.currentVersion}` : ""}
          </p>
        </div>
        <button
          type="button"
          aria-label={gt`Dismiss update panel`}
          className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
          onClick={() => setDismissedVersion(version)}
        >
          <XIcon className="size-4" />
        </button>
      </header>

      <div className="space-y-3 px-4 py-3">
        {showProgress ? (
          <>
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium">{Math.floor(progress.percent)}%</span>
              <span className="text-muted-foreground">
                {formatBytes(progress.transferredBytes)}
                {progress.totalBytes !== null ? ` / ${formatBytes(progress.totalBytes)}` : ""}
              </span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-secondary">
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-300 ease-out"
                style={{ width: `${Math.max(2, progress.percent)}%` }}
              />
            </div>
            <div className="flex items-center justify-between text-2xs text-muted-foreground">
              <span>{formatSpeed(progress.bytesPerSecond)}</span>
              <span>
                {fullSizeBytes !== null && downloadMode === "differential"
                  ? `${gt`Full package`} ${formatBytes(fullSizeBytes)}`
                  : gt`Verifying package`}
              </span>
            </div>
            <button
              type="button"
              className="w-full rounded-md border border-border px-3 py-1.5 text-xs font-medium transition-colors hover:bg-secondary disabled:opacity-50"
              disabled={busy}
              onClick={() => void handleCancel()}
            >
              {busy ? gt`Cancelling...` : gt`Cancel download`}
            </button>
          </>
        ) : null}

        {showAvailable ? (
          <>
            {state.message ? (
              <p className="rounded-md bg-secondary/70 px-2.5 py-2 text-xs text-muted-foreground">
                {state.message}
              </p>
            ) : null}
            {isDesktopUpdateChecksumError(state.message) ? (
              <p className="rounded-md bg-destructive/10 px-2.5 py-2 text-xs text-destructive">
                {gt`The downloaded package did not pass verification. Please retry.`}
              </p>
            ) : null}
            {releaseNote ? (
              <div className="max-h-44 space-y-1 overflow-y-auto text-xs text-muted-foreground">
                {releaseNote.items.slice(0, 5).map((item) => (
                  <p className="line-clamp-2" key={item}>
                    · {item}
                  </p>
                ))}
              </div>
            ) : null}
            <div className="flex gap-2">
              <button
                type="button"
                className="flex-1 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
                disabled={busy}
                onClick={() => void handleDownload()}
              >
                {gt`Download update`}
              </button>
              <button
                type="button"
                className="rounded-md border border-border px-3 py-1.5 text-xs font-medium transition-colors hover:bg-secondary"
                onClick={() => setDismissedVersion(version)}
              >
                {gt`Later`}
              </button>
            </div>
          </>
        ) : null}

        {showDownloaded ? (
          <>
            {releaseNote ? (
              <div className="max-h-44 space-y-1 overflow-y-auto text-xs text-muted-foreground">
                {releaseNote.items.slice(0, 5).map((item) => (
                  <p className="line-clamp-2" key={item}>
                    · {item}
                  </p>
                ))}
              </div>
            ) : null}
            <p
              className={
                state.errorContext === "install"
                  ? "text-2xs text-destructive"
                  : "text-2xs text-muted-foreground"
              }
            >
              {state.errorContext === "install" && state.message
                ? state.message
                : gt`The update package was downloaded and verified. Restart to install it.`}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                className="flex-1 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
                disabled={busy}
                onClick={() => void handleInstall()}
              >
                {busy
                  ? gt`Installing...`
                  : state.errorContext === "install"
                    ? gt`Retry install`
                    : gt`Restart and install`}
              </button>
              <button
                type="button"
                className="rounded-md border border-border px-3 py-1.5 text-xs font-medium transition-colors hover:bg-secondary"
                onClick={() => setDismissedVersion(version)}
              >
                {gt`Later`}
              </button>
            </div>
          </>
        ) : null}

        {showError ? (
          <>
            <p className="text-xs text-muted-foreground">
              {state.message?.trim() || gt`The update failed. Please retry.`}
            </p>
            {isDesktopUpdateChecksumError(state.message) ? (
              <p className="rounded-md bg-destructive/10 px-2.5 py-2 text-xs text-destructive">
                {gt`The downloaded package did not pass verification. Please retry.`}
              </p>
            ) : null}
            <div className="flex gap-2">
              <button
                type="button"
                className="flex-1 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50"
                disabled={busy}
                onClick={() => void handleRetry()}
              >
                {busy ? gt`Retrying...` : gt`Retry`}
              </button>
              <button
                type="button"
                className="rounded-md border border-border px-3 py-1.5 text-xs font-medium transition-colors hover:bg-secondary"
                onClick={() => setDismissedVersion(version)}
              >
                {gt`Later`}
              </button>
            </div>
          </>
        ) : null}

        {showProgress && state.message ? (
          <p className="text-2xs text-muted-foreground">{state.message}</p>
        ) : null}

        {releaseUrl ? (
          <button
            type="button"
            className="text-left text-2xs text-muted-foreground underline decoration-dotted underline-offset-2 hover:text-foreground"
            onClick={() => void openDesktopUpdateReleaseNotes(bridge, releaseUrl)}
          >
            {gt`Read release notes`}
          </button>
        ) : null}
      </div>
    </section>
  );
}
