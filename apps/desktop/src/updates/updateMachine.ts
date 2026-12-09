import type {
  DesktopRuntimeInfo,
  DesktopUpdateChannel,
  DesktopUpdateReleaseNote,
  DesktopUpdateState,
} from "@t3tools/contracts";

export interface DesktopUpdateProgressSample {
  readonly percent: number;
  readonly transferred?: number | null;
  readonly total?: number | null;
  readonly bytesPerSecond?: number | null;
}

function nextStatusAfterDownloadFailure(
  currentState: DesktopUpdateState,
): DesktopUpdateState["status"] {
  return currentState.availableVersion ? "available" : "error";
}

// A mismatch describes only the check that found it.
function withoutTrackMismatch({
  trackMismatch: _trackMismatch,
  ...state
}: DesktopUpdateState): DesktopUpdateState {
  return state;
}

function clearDownloadMeasurements(
  state: DesktopUpdateState,
  downloadPercent: number | null = null,
): DesktopUpdateState {
  return {
    ...state,
    downloadPercent,
    downloadTransferredBytes: null,
    downloadTotalBytes: null,
    downloadBytesPerSecond: null,
    downloadMode: null,
  };
}

function getCanRetryAfterDownloadFailure(currentState: DesktopUpdateState): boolean {
  return currentState.availableVersion !== null;
}

export function createInitialDesktopUpdateState(
  currentVersion: string,
  runtimeInfo: DesktopRuntimeInfo,
  channel: DesktopUpdateChannel,
): DesktopUpdateState {
  return {
    enabled: false,
    status: "disabled",
    channel,
    currentVersion,
    hostArch: runtimeInfo.hostArch,
    appArch: runtimeInfo.appArch,
    runningUnderArm64Translation: runtimeInfo.runningUnderArm64Translation,
    availableVersion: null,
    downloadedVersion: null,
    releaseNotes: [],
    omittedReleaseCount: 0,
    downloadPercent: null,
    updateSizeBytes: null,
    downloadTransferredBytes: null,
    downloadTotalBytes: null,
    downloadBytesPerSecond: null,
    downloadMode: null,
    checkedAt: null,
    message: null,
    errorContext: null,
    canRetry: false,
  };
}

export function reduceDesktopUpdateStateOnCheckStart(
  state: DesktopUpdateState,
  checkedAt: string,
): DesktopUpdateState {
  const hasDownloadedUpdate = state.downloadedVersion !== null;
  return clearDownloadMeasurements(
    {
      ...withoutTrackMismatch(state),
      status: "checking",
      checkedAt,
      releaseNotes: hasDownloadedUpdate ? state.releaseNotes : [],
      omittedReleaseCount: hasDownloadedUpdate ? state.omittedReleaseCount : 0,
      message: null,
      errorContext: null,
      canRetry: false,
    },
    hasDownloadedUpdate ? 100 : null,
  );
}

export function reduceDesktopUpdateStateOnCheckFailure(
  state: DesktopUpdateState,
  message: string,
  checkedAt: string,
  trackMismatch?: DesktopUpdateState["trackMismatch"],
): DesktopUpdateState {
  if (state.downloadedVersion !== null) {
    return clearDownloadMeasurements(
      {
        ...withoutTrackMismatch(state),
        status: "downloaded",
        message: null,
        checkedAt,
        errorContext: null,
        canRetry: true,
      },
      100,
    );
  }

  return clearDownloadMeasurements({
    ...withoutTrackMismatch(state),
    status: "error",
    message,
    checkedAt,
    errorContext: "check",
    canRetry: true,
    ...(trackMismatch === undefined ? {} : { trackMismatch }),
  });
}

export function reduceDesktopUpdateStateOnUpdateAvailable(
  state: DesktopUpdateState,
  version: string,
  checkedAt: string,
  releaseNotes: ReadonlyArray<DesktopUpdateReleaseNote> = [],
  omittedReleaseCount = 0,
  updateSizeBytes: number | null = null,
): DesktopUpdateState {
  const isDownloadedVersion = state.downloadedVersion === version;
  const preserveReleaseNotes = isDownloadedVersion && releaseNotes.length === 0;
  return clearDownloadMeasurements(
    {
      ...withoutTrackMismatch(state),
      status: isDownloadedVersion ? "downloaded" : "available",
      availableVersion: version,
      downloadedVersion: isDownloadedVersion ? version : null,
      releaseNotes: preserveReleaseNotes ? state.releaseNotes : releaseNotes,
      omittedReleaseCount: preserveReleaseNotes ? state.omittedReleaseCount : omittedReleaseCount,
      updateSizeBytes: isDownloadedVersion
        ? (state.updateSizeBytes ?? updateSizeBytes)
        : updateSizeBytes,
      checkedAt,
      message: null,
      errorContext: null,
      canRetry: isDownloadedVersion,
    },
    isDownloadedVersion ? 100 : null,
  );
}

export function reduceDesktopUpdateStateOnNoUpdate(
  state: DesktopUpdateState,
  checkedAt: string,
): DesktopUpdateState {
  if (state.downloadedVersion !== null) {
    return clearDownloadMeasurements(
      {
        ...withoutTrackMismatch(state),
        status: "downloaded",
        availableVersion: state.downloadedVersion,
        checkedAt,
        message: null,
        errorContext: null,
        canRetry: true,
      },
      100,
    );
  }

  return clearDownloadMeasurements({
    ...withoutTrackMismatch(state),
    status: "up-to-date",
    availableVersion: null,
    downloadedVersion: null,
    releaseNotes: [],
    omittedReleaseCount: 0,
    checkedAt,
    message: null,
    errorContext: null,
    canRetry: false,
  });
}

export function reduceDesktopUpdateStateOnDownloadStart(
  state: DesktopUpdateState,
  measuredTotalBytes: number | null = null,
): DesktopUpdateState {
  return {
    ...withoutTrackMismatch(state),
    status: "downloading",
    downloadPercent: 0,
    downloadTransferredBytes: 0,
    downloadTotalBytes: measuredTotalBytes,
    downloadBytesPerSecond: 0,
    downloadMode: null,
    message: null,
    errorContext: null,
    canRetry: false,
  };
}

export function reduceDesktopUpdateStateOnDownloadFailure(
  state: DesktopUpdateState,
  message: string,
): DesktopUpdateState {
  return clearDownloadMeasurements({
    ...withoutTrackMismatch(state),
    status: nextStatusAfterDownloadFailure(state),
    message,
    errorContext: "download",
    canRetry: getCanRetryAfterDownloadFailure(state),
  });
}

export function reduceDesktopUpdateStateOnDownloadProgress(
  state: DesktopUpdateState,
  progress: DesktopUpdateProgressSample,
): DesktopUpdateState {
  const total = Number.isFinite(progress.total) ? (progress.total ?? null) : null;
  const fullSize = state.updateSizeBytes ?? null;
  // A blockmap transfer is much smaller than the full installer; full downloads match its size.
  const downloadMode =
    total !== null && total > 0 && fullSize !== null
      ? total < fullSize - 1024 * 1024
        ? "differential"
        : "full"
      : (state.downloadMode ?? null);
  return {
    ...withoutTrackMismatch(state),
    status: "downloading",
    downloadPercent: progress.percent,
    downloadTransferredBytes: Number.isFinite(progress.transferred)
      ? (progress.transferred ?? null)
      : null,
    downloadTotalBytes: total,
    downloadBytesPerSecond: Number.isFinite(progress.bytesPerSecond)
      ? (progress.bytesPerSecond ?? null)
      : null,
    downloadMode,
    message: null,
    errorContext: null,
    canRetry: false,
  };
}

export function reduceDesktopUpdateStateOnDownloadFallback(
  state: DesktopUpdateState,
  message: string,
): DesktopUpdateState {
  return {
    ...withoutTrackMismatch(state),
    status: "downloading",
    downloadPercent: 0,
    downloadTransferredBytes: 0,
    downloadTotalBytes: null,
    downloadBytesPerSecond: null,
    downloadMode: "full",
    message,
    errorContext: null,
    canRetry: false,
  };
}

export function reduceDesktopUpdateStateOnDownloadComplete(
  state: DesktopUpdateState,
  version: string,
): DesktopUpdateState {
  return {
    ...withoutTrackMismatch(state),
    status: "downloaded",
    availableVersion: version,
    downloadedVersion: version,
    downloadPercent: 100,
    downloadTransferredBytes: state.downloadTotalBytes ?? state.downloadTransferredBytes ?? null,
    downloadBytesPerSecond: null,
    message: null,
    errorContext: null,
    canRetry: true,
  };
}

export function reduceDesktopUpdateStateOnDownloadCancelled(
  state: DesktopUpdateState,
): DesktopUpdateState {
  if (state.downloadedVersion !== null) return state;
  return {
    ...withoutTrackMismatch(state),
    ...clearDownloadMeasurements(state),
    status: state.availableVersion ? "available" : "idle",
    message: "下载已取消，可随时重新下载。",
    errorContext: null,
    canRetry: state.availableVersion !== null,
  };
}

export function reduceDesktopUpdateStateOnDownloadLost(
  state: DesktopUpdateState,
): DesktopUpdateState {
  if (state.downloadedVersion === null) return state;
  return {
    ...withoutTrackMismatch(state),
    status: "available",
    availableVersion: state.downloadedVersion,
    downloadedVersion: null,
    downloadPercent: null,
    downloadTransferredBytes: null,
    downloadTotalBytes: null,
    downloadBytesPerSecond: null,
    downloadMode: null,
    message: null,
    errorContext: null,
    canRetry: false,
  };
}

export function reduceDesktopUpdateStateOnInstallFailure(
  state: DesktopUpdateState,
  message: string,
): DesktopUpdateState {
  return {
    ...withoutTrackMismatch(state),
    status: "downloaded",
    message,
    errorContext: "install",
    canRetry: true,
  };
}

export interface DesktopUpdateInstallRecord {
  readonly fromVersion: string;
  readonly targetVersion: string;
}

export function resolveNotAppliedInstallVersion(
  record: DesktopUpdateInstallRecord,
  appVersion: string,
): string | null {
  return record.fromVersion === appVersion && record.targetVersion !== appVersion
    ? record.targetVersion
    : null;
}
