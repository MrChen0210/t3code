import { describe, expect, it } from "vite-plus/test";
import type { DesktopUpdateState } from "@t3tools/contracts";

import {
  formatBytes,
  formatSpeed,
  getDesktopUpdateButtonTooltip,
  getDesktopUpdateDownloadProgress,
  isDesktopUpdateChecksumError,
  getDesktopUpdateActionError,
  getDesktopUpdateReleaseHistoryUrl,
  getDesktopUpdateReleaseTag,
  getDesktopUpdateReleaseUrl,
  installDesktopUpdate,
  resolveDesktopUpdateButtonAction,
} from "./desktopUpdate.logic";

const baseState: DesktopUpdateState = {
  enabled: true,
  status: "idle",
  channel: "latest",
  currentVersion: "1.0.0",
  hostArch: "x64",
  appArch: "x64",
  runningUnderArm64Translation: false,
  availableVersion: null,
  downloadedVersion: null,
  releaseNotes: [],
  omittedReleaseCount: 0,
  downloadPercent: null,
  checkedAt: null,
  message: null,
  errorContext: null,
  canRetry: false,
};

describe("desktop update button state", () => {
  it("keeps retry action available after a download error", () => {
    const state: DesktopUpdateState = {
      ...baseState,
      status: "error",
      availableVersion: "1.1.0",
      message: "network timeout",
      errorContext: "download",
      canRetry: true,
    };
    expect(resolveDesktopUpdateButtonAction(state)).toBe("download");
    expect(getDesktopUpdateButtonTooltip(state)).toContain("Click to retry");
  });

  it("reports an install the desktop refuses after accepting it", async () => {
    const downloaded: DesktopUpdateState = {
      ...baseState,
      status: "downloaded",
      availableVersion: "1.1.0",
      downloadedVersion: "1.1.0",
    };
    const failed: DesktopUpdateState = {
      ...downloaded,
      message: "OSStatus error -60006.",
      errorContext: "install",
      canRetry: true,
    };
    const listeners = new Set<(state: DesktopUpdateState) => void>();
    const emit = (state: DesktopUpdateState) => listeners.forEach((listener) => listener(state));
    const install = installDesktopUpdate({
      onUpdateState: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      installUpdate: async () => {
        // A retry's pre-install check can restore the previous failure before the restart starts.
        emit(failed);
        return { accepted: true, completed: false, state: downloaded };
      },
    });
    let settled = false;
    void install.then(() => {
      settled = true;
    });
    await Promise.resolve();
    await Promise.resolve();
    expect(settled).toBe(false);
    emit(failed);
    const result = await install;
    expect(getDesktopUpdateActionError(result)).toBe("OSStatus error -60006.");
    expect(listeners.size).toBe(0);
  });

  it("points manual download and release links at the custom fork", () => {
    expect(getDesktopUpdateReleaseTag("0.1.14-custom.20261207.50")).toBe(
      "stable-0.1.14-custom.20261207.50",
    );
    expect(getDesktopUpdateReleaseTag("0.1.14")).toBe("v0.1.14");
    expect(getDesktopUpdateReleaseUrl("0.1.14-custom.20261207.50")).toBe(
      "https://github.com/MrChen0210/t3code/releases/tag/stable-0.1.14-custom.20261207.50",
    );
    expect(getDesktopUpdateReleaseHistoryUrl()).toBe(
      "https://github.com/MrChen0210/t3code/releases",
    );
  });

  it("prefers a newly available release over a stale downloaded version", () => {
    const state: DesktopUpdateState = {
      ...baseState,
      status: "available",
      availableVersion: "1.2.0",
      downloadedVersion: "1.1.0",
    };
    expect(resolveDesktopUpdateButtonAction(state)).toBe("download");
  });
  it("prompts to restart when the update is downloaded", () => {
    const state: DesktopUpdateState = {
      ...baseState,
      status: "downloaded",
      availableVersion: "1.1.0",
      downloadedVersion: "1.1.0",
      downloadPercent: 100,
    };
    expect(getDesktopUpdateButtonTooltip(state)).toContain("Click to restart and install");
  });
});

describe("desktop update download progress", () => {
  it("formats bytes and speed for the progress panel", () => {
    expect(formatBytes(0)).toBe("");
    expect(formatBytes(1536)).toBe("1.5 KB");
    expect(formatSpeed(2 * 1024 * 1024)).toBe("2.0 MB/s");
  });

  it("reads percent, transferred, total, speed, and mode from state", () => {
    const progress = getDesktopUpdateDownloadProgress({
      ...baseState,
      status: "downloading",
      downloadPercent: 37,
      downloadTransferredBytes: 4096,
      downloadTotalBytes: 8192,
      downloadBytesPerSecond: 2048,
      downloadMode: "differential",
      updateSizeBytes: 100000,
    });
    expect(progress.percent).toBe(37);
    expect(progress.transferredBytes).toBe(4096);
    expect(progress.totalBytes).toBe(8192);
    expect(progress.bytesPerSecond).toBe(2048);
    expect(progress.mode).toBe("differential");
  });

  it("recognizes checksum failures from download errors", () => {
    expect(isDesktopUpdateChecksumError("sha512 checksum mismatch")).toBe(true);
    expect(isDesktopUpdateChecksumError("network timeout")).toBe(false);
  });
});
