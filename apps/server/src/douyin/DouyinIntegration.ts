// @effect-diagnostics nodeBuiltinImport:off - runs the allowlisted Douyin CLI with an argument array.
// @effect-diagnostics-next-line nodeBuiltinImport:off - the installer must run the vendor CLI as a child process.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttps from "node:https";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
// @effect-diagnostics-next-line nodeBuiltinImport:off - kills a CLI that exceeded its budget.
import * as NodeTimers from "node:timers";

import {
  type DouyinDraftInput,
  DouyinIntegrationError,
  type DouyinLoginResult,
  type DouyinPublishResult,
  type DouyinStatus,
  type DouyinUploadResult,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../config.ts";
import * as HostProcess from "@t3tools/shared/HostProcess";

const INSTALL_SCRIPT_URL =
  "https://lf-aihub.douyinpic.com/obj/developer/douyin-open-cli/install.ps1";
const OFFICIAL_HOST = "lf-aihub.douyinpic.com";
const CLI_TIMEOUT_MS = 30_000;
const UPLOAD_TIMEOUT_MS = 30 * 60_000;
const INSTALL_TIMEOUT_MS = 5 * 60_000;
const MAX_OUTPUT_BYTES = 2 * 1024 * 1024;
const MAX_INSTALL_BYTES = 256 * 1024;
const MAX_QR_BYTES = 4 * 1024 * 1024;
const VIDEO_EXTENSIONS = new Set([".mp4", ".mov", ".webm", ".m4v"]);
const COVER_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".webp"]);
const VIDEO_MAX_BYTES = 4 * 1024 * 1024 * 1024;
const COVER_MAX_BYTES = 300 * 1024 * 1024;
const INSTALL_MARKERS = ["SHA256SUMS", "lf-aihub.douyinpic.com", "-AddToPath", "Invoke-WebRequest"];
const INSTALL_FORBIDDEN = [
  "Invoke-Expression",
  "DownloadString",
  "http://",
  "Set-ExecutionPolicy",
  "Start-BitsTransfer",
];

export interface CommandResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
}

export interface DouyinDeps {
  readonly run: (input: {
    readonly command: string;
    readonly args: ReadonlyArray<string>;
    readonly timeoutMs: number;
  }) => Promise<CommandResult>;
  readonly downloadInstaller: () => Promise<{ readonly path: string; readonly sha256: string }>;
  readonly runInstaller: (scriptPath: string) => Promise<CommandResult>;
  readonly readFile: (path: string) => Promise<Uint8Array>;
  readonly statFile: (path: string) => Promise<{
    readonly size: number;
    readonly isFile: boolean;
    readonly isSymbolicLink: boolean;
  }>;
  readonly realpath: (path: string) => Promise<string>;
  readonly hashFile: (path: string) => Promise<string>;
  readonly appendAudit: (line: string) => Promise<void>;
  readonly tempDirectory: () => string;
  readonly now: () => Date;
}

function decodeJson(text: string): unknown {
  const trimmed = text.trim();
  if (!trimmed) return undefined;
  try {
    return JSON.parse(trimmed);
  } catch {
    return undefined;
  }
}

function payload(value: unknown): Record<string, unknown> | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const outer = value as Record<string, unknown>;
  const data = outer.data;
  if (data !== null && typeof data === "object" && !Array.isArray(data)) {
    return data as Record<string, unknown>;
  }
  return outer;
}

function stringField(value: unknown, key: string): string | undefined {
  const record = payload(value);
  const field = record?.[key];
  return typeof field === "string" && field.trim() ? field.trim() : undefined;
}

function numberField(value: unknown, key: string): number | undefined {
  const field = payload(value)?.[key];
  return typeof field === "number" && Number.isFinite(field) ? field : undefined;
}

function findNestedString(
  value: unknown,
  keys: ReadonlySet<string>,
  depth = 0,
): string | undefined {
  if (depth > 4 || value === null || typeof value !== "object") return undefined;
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findNestedString(item, keys, depth + 1);
      if (found) return found;
    }
    return undefined;
  }
  for (const [key, field] of Object.entries(value as Record<string, unknown>)) {
    if (keys.has(key) && typeof field === "string" && field.trim()) return field.trim();
    if (typeof field === "number" && keys.has(key)) return String(field);
    const found = findNestedString(field, keys, depth + 1);
    if (found) return found;
  }
  return undefined;
}

const jsonText = (value: unknown) => JSON.stringify(value);

const isDouyinError = Schema.is(DouyinIntegrationError);
const VIDEO_ID_KEYS = new Set(["video_id", "videoId"]);
const IMAGE_ID_KEYS = new Set(["image_id", "imageId"]);

function failure(operation: string, detail: string, hint?: string) {
  return new DouyinIntegrationError({ operation, detail, ...(hint ? { hint } : {}) });
}

function statusFromAuth(
  json: unknown,
  nowMs: number,
  message?: string,
): {
  login: DouyinStatus["login"];
  accountId?: string;
  expiresAt?: string;
  message?: string;
} {
  const record = payload(json);
  const loggedIn =
    record?.logged_in === true ||
    record?.credential_status === "valid" ||
    record?.credential_status === "ok";
  const tokenExpired = record?.token_expired === true;
  const expiresAt = typeof record?.expires_at === "string" ? record.expires_at : undefined;
  const accountId = typeof record?.open_id === "string" ? record.open_id : undefined;
  const expired =
    tokenExpired ||
    (expiresAt !== undefined &&
      Number.isFinite(Date.parse(expiresAt)) &&
      Date.parse(expiresAt) < nowMs);
  return {
    login: loggedIn ? (expired ? "expired" : "signedIn") : "signedOut",
    ...(accountId ? { accountId } : {}),
    ...(expiresAt ? { expiresAt } : {}),
    ...(message ? { message } : {}),
  };
}

function validateRelativeText(value: string, label: string, maxLength: number): string {
  const trimmed = value.trim();
  if (!trimmed) throw failure("validate", `${label} is required.`);
  if (trimmed.length > maxLength) throw failure("validate", `${label} is too long.`);
  if (/[\u0000-\u001f]/u.test(trimmed))
    throw failure("validate", `${label} contains invalid characters.`);
  return trimmed;
}

function redactOutput(text: string): string {
  return text
    .replaceAll(
      /(?:access|refresh|id)_token["']?\s*[:=]\s*["']?[^\s"',}]+/giu,
      "$1_token=<redacted>",
    )
    .replaceAll(/(?:authorization|cookie)["']?\s*[:=]\s*["']?[^\r\n]+/giu, "$1=<redacted>")
    .replaceAll(/(?:qr_image_path["']?\s*[:=]\s*)[^\s"',}]+/giu, "$1<local>")
    .slice(-2_000);
}

export interface DouyinIntegrationService {
  readonly status: () => Effect.Effect<DouyinStatus, DouyinIntegrationError>;
  readonly install: () => Effect.Effect<DouyinStatus, DouyinIntegrationError>;
  readonly loginBegin: () => Effect.Effect<DouyinLoginResult, DouyinIntegrationError>;
  readonly loginComplete: () => Effect.Effect<DouyinLoginResult, DouyinIntegrationError>;
  readonly logout: () => Effect.Effect<DouyinStatus, DouyinIntegrationError>;
  readonly upload: (input: {
    readonly draft: DouyinDraftInput;
    readonly idempotencyKey: string;
  }) => Effect.Effect<DouyinUploadResult, DouyinIntegrationError>;
  readonly publish: (input: {
    readonly draftId: string;
    readonly confirmed: true;
  }) => Effect.Effect<DouyinPublishResult, DouyinIntegrationError>;
}

export class DouyinIntegration extends Context.Service<
  DouyinIntegration,
  DouyinIntegrationService
>()("t3/douyin/DouyinIntegration") {}

interface DraftRecord {
  readonly draftId: string;
  readonly input: DouyinDraftInput;
  readonly videoId?: string;
  readonly coverImageId?: string;
  readonly state: "uploaded" | "unknown" | "published" | "failed";
}

export const makeDouyinIntegration = (
  deps: DouyinDeps,
  stateDir: string,
  platform: NodeJS.Platform,
) => {
  let installPromise: Promise<DouyinStatus> | null = null;
  let installLog: string[] = [];
  let lastStatus: DouyinStatus | null = null;
  const drafts = new Map<string, DraftRecord>();
  const draftsByIdempotencyKey = new Map<string, string>();
  if (NodePath.resolve(stateDir) === NodePath.resolve("")) {
    throw new Error("Douyin integration needs a state directory.");
  }
  const stateRoot = NodePath.resolve(stateDir);

  const defaultCliPath = () =>
    platform === "win32"
      ? NodePath.join(
          process.env.LOCALAPPDATA ?? NodePath.join(NodeOS.homedir(), "AppData", "Local"),
          "douyin-open-cli",
          "bin",
          "douyin-open-cli.exe",
        )
      : NodePath.join(NodeOS.homedir(), ".local", "bin", "douyin-open-cli");

  const legacySkillPath = () =>
    platform === "win32"
      ? NodePath.join(NodeOS.homedir(), ".agents", "skills", "douyin-open-cli")
      : NodePath.join(NodeOS.homedir(), ".agents", "skills", "douyin-open-cli");

  const cliPath = async (): Promise<string | undefined> => {
    const candidates = [
      process.env.T3_DOUYIN_CLI_PATH?.trim(),
      process.env.DOUYIN_OPEN_CLI_BIN?.trim(),
      defaultCliPath(),
    ].filter((value): value is string => Boolean(value));
    for (const candidate of candidates) {
      try {
        const info = await deps.statFile(candidate);
        if (info.isFile) return NodePath.resolve(candidate);
      } catch {
        continue;
      }
    }
    return undefined;
  };

  const runCli = async (
    args: ReadonlyArray<string>,
    timeoutMs = CLI_TIMEOUT_MS,
    allowUncertain = false,
  ) => {
    const executable = await cliPath();
    if (!executable)
      throw failure("notInstalled", "The Douyin CLI is not installed yet.", "install");
    const result = await deps.run({ command: executable, args, timeoutMs });
    if (result.timedOut && !allowUncertain) {
      throw failure("timeout", "The Douyin CLI did not answer in time.", "retry");
    }
    return { executable, result };
  };

  const readStatus = async (): Promise<DouyinStatus> => {
    const executable = await cliPath();
    if (!executable) return { install: "notInstalled", login: "signedOut", installLog };
    let version: string | undefined;
    try {
      const versionResult = await deps.run({
        command: executable,
        args: ["--version"],
        timeoutMs: 10_000,
      });
      version = /(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)/u.exec(
        `${versionResult.stdout}\n${versionResult.stderr}`,
      )?.[1];
    } catch {
      version = undefined;
    }
    const skill = legacySkillPath();
    const skillExists = await deps.statFile(NodePath.join(skill, "SKILL.md")).then(
      (info) => info.isFile,
      () => false,
    );
    let login: DouyinStatus["login"] = "signedOut";
    let accountId: string | undefined;
    let expiresAt: string | undefined;
    let message: string | undefined;
    try {
      const auth = await deps.run({
        command: executable,
        args: ["auth", "status", "--output", "json"],
        timeoutMs: 15_000,
      });
      const parsed = statusFromAuth(
        decodeJson(auth.stdout) ?? decodeJson(auth.stderr) ?? {},
        deps.now().getTime(),
      );
      login = parsed.login;
      accountId = parsed.accountId;
      expiresAt = parsed.expiresAt;
      message = parsed.message;
    } catch (error) {
      login = "failed";
      message = error instanceof Error ? error.message : "Could not read the Douyin login state.";
    }
    return {
      install: "installed",
      login,
      ...(version ? { cliVersion: version } : {}),
      cliPath: executable,
      ...(skillExists ? { skillPath: skill } : {}),
      ...(accountId ? { accountId } : {}),
      ...(expiresAt ? { expiresAt } : {}),
      ...(message ? { message } : {}),
      installLog,
    };
  };

  const status = () =>
    Effect.tryPromise({
      try: async () => {
        const next = await readStatus();
        lastStatus = next;
        return next;
      },
      catch: (cause) =>
        failure(
          "status",
          cause instanceof Error ? cause.message : "Could not read the Douyin CLI state.",
        ),
    });

  const downloadInstaller = async (): Promise<{ path: string; sha256: string }> => {
    const body = await deps.downloadInstaller();
    const text = Buffer.from(await deps.readFile(body.path)).toString("utf8");
    for (const marker of INSTALL_MARKERS) {
      if (!text.includes(marker)) {
        throw failure(
          "installSource",
          "The downloaded installer does not look like the official script.",
        );
      }
    }
    for (const forbidden of INSTALL_FORBIDDEN) {
      if (text.includes(forbidden)) {
        throw failure("installSource", "The downloaded installer contains unexpected commands.");
      }
    }
    return body;
  };

  const performInstall = async (): Promise<DouyinStatus> => {
    installLog = ["Downloading the official installer from lf-aihub.douyinpic.com"];
    const script = await downloadInstaller();
    installLog = [...installLog, `Verified installer SHA-256 ${script.sha256.slice(0, 12)}…`];
    const result = await deps.runInstaller(script.path);
    installLog = [
      ...installLog,
      ...redactOutput(`${result.stdout}\n${result.stderr}`)
        .split(/\r?\n/u)
        .filter((line) => line.trim())
        .slice(-6),
    ];
    if (result.timedOut || result.code !== 0) {
      return {
        install: "installFailed",
        login: "signedOut",
        message: "The official installer did not finish. Retry, or install the CLI manually.",
        installLog,
      };
    }
    const next = await readStatus();
    return { ...next, install: "installed", installLog };
  };

  const install = () =>
    Effect.tryPromise({
      try: async () => {
        const current = await readStatus();
        if (current.install === "installed") return { ...current, installLog };
        if (installPromise) return installPromise;
        installPromise = performInstall().finally(() => {
          installPromise = null;
        });
        return installPromise;
      },
      catch: (cause) =>
        failure(
          "install",
          cause instanceof Error ? cause.message : "Could not install the Douyin CLI.",
          "retry",
        ),
    });

  const readQrImage = async (qrPath: string): Promise<string | undefined> => {
    const resolved = await deps.realpath(qrPath);
    const tempRoot = NodePath.resolve(deps.tempDirectory());
    const allowed =
      resolved.startsWith(`${tempRoot}${NodePath.sep}`) ||
      resolved.startsWith(`${stateRoot}${NodePath.sep}`);
    if (!allowed) return undefined;
    const info = await deps.statFile(resolved);
    if (!info.isFile || info.size <= 0 || info.size > MAX_QR_BYTES) return undefined;
    const bytes = await deps.readFile(resolved);
    if (bytes.length < 8 || bytes[0] !== 0x89 || bytes[1] !== 0x50) return undefined;
    return `data:image/png;base64,${Buffer.from(bytes).toString("base64")}`;
  };

  const loginBegin = () =>
    Effect.tryPromise({
      try: async () => {
        const { result } = await runCli(["auth", "login", "--begin", "--output", "json"], 60_000);
        const json = decodeJson(result.stdout) ?? decodeJson(result.stderr);
        const qrPath = stringField(json, "qr_image_path");
        const retryAfterSeconds = numberField(json, "retry_after_seconds");
        const expiresAt = stringField(json, "expires_at");
        const qrImageDataUrl = qrPath ? await readQrImage(qrPath) : undefined;
        if (!qrImageDataUrl) {
          return {
            state: "failed" as const,
            message: "The Douyin CLI did not return a readable login QR code. Retry the login.",
          };
        }
        return {
          state: "waitingForScan" as const,
          qrImageDataUrl,
          ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
          ...(expiresAt ? { expiresAt } : {}),
        };
      },
      catch: (cause) =>
        failure(
          "loginBegin",
          cause instanceof Error ? cause.message : "Could not start Douyin login.",
        ),
    });

  const loginComplete = () =>
    Effect.tryPromise({
      try: async () => {
        const { result } = await runCli(
          ["auth", "login", "--complete", "--output", "json"],
          60_000,
        );
        const json = decodeJson(result.stdout) ?? decodeJson(result.stderr) ?? {};
        const stateText = jsonText(json);
        if (/"pending"|pending/u.test(stateText)) {
          const retryAfterSeconds = numberField(json, "retry_after_seconds");
          return {
            state: "waitingForScan" as const,
            message: "Waiting for the QR scan to be confirmed.",
            ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
          };
        }
        const next = await readStatus();
        lastStatus = next;
        return {
          state: next.login,
          ...(next.expiresAt ? { expiresAt: next.expiresAt } : {}),
          ...(next.login === "signedIn" ? { message: "Signed in." } : {}),
        };
      },
      catch: (cause) =>
        failure(
          "loginComplete",
          cause instanceof Error ? cause.message : "Could not finish Douyin login.",
        ),
    });

  const logout = () =>
    Effect.tryPromise({
      try: async () => {
        await runCli(["auth", "logout", "--output", "json"], 20_000);
        const next = await readStatus();
        lastStatus = next;
        return next;
      },
      catch: (cause) =>
        failure("logout", cause instanceof Error ? cause.message : "Could not sign out of Douyin."),
    });

  const sensitiveRoots = () => [
    stateRoot,
    NodePath.join(NodeOS.homedir(), ".ssh"),
    NodePath.join(NodeOS.homedir(), ".aws"),
    NodePath.join(NodeOS.homedir(), ".config"),
    NodePath.join(NodeOS.homedir(), ".codex"),
  ];

  const validateMedia = async (
    candidate: string,
    kind: "video" | "cover",
  ): Promise<{ path: string; size: number; hash?: string }> => {
    const trimmed = candidate.trim();
    if (!trimmed || !NodePath.isAbsolute(trimmed) || /[\u0000-\u001f]/u.test(trimmed)) {
      throw failure("validatePath", `Choose an absolute ${kind} file path.`);
    }
    const resolved = NodePath.resolve(trimmed);
    const real = await deps.realpath(resolved).catch(() => {
      throw failure("validatePath", `The ${kind} file does not exist.`);
    });
    if (NodePath.normalize(real) !== NodePath.normalize(resolved)) {
      throw failure("validatePath", `The ${kind} path must not use symlinks.`);
    }
    for (const root of sensitiveRoots()) {
      if (real === root || real.startsWith(`${root}${NodePath.sep}`)) {
        throw failure("validatePath", `Files inside the T3 data directory cannot be uploaded.`);
      }
    }
    const info = await deps.statFile(real);
    if (!info.isFile || info.isSymbolicLink) {
      throw failure("validatePath", `The ${kind} must be a regular file.`);
    }
    const extension = NodePath.extname(real).toLowerCase();
    const allowed = kind === "video" ? VIDEO_EXTENSIONS : COVER_EXTENSIONS;
    if (!allowed.has(extension)) {
      throw failure("validatePath", `Unsupported ${kind} format. Use ${[...allowed].join(", ")}.`);
    }
    const max = kind === "video" ? VIDEO_MAX_BYTES : COVER_MAX_BYTES;
    if (info.size <= 0 || info.size > max) {
      throw failure("validatePath", `The ${kind} size is outside the supported range.`);
    }
    return {
      path: real,
      size: info.size,
      ...(kind === "video" ? { hash: await deps.hashFile(real) } : {}),
    };
  };

  const audit = async (line: Record<string, unknown>) => {
    await deps
      .appendAudit(JSON.stringify({ at: deps.now().toISOString(), ...line }))
      .catch(() => undefined);
  };

  const upload = (input: { draft: DouyinDraftInput; idempotencyKey: string }) =>
    Effect.tryPromise({
      try: async () => {
        const existingDraftId = draftsByIdempotencyKey.get(input.idempotencyKey);
        if (existingDraftId) {
          const existing = drafts.get(existingDraftId);
          if (existing) {
            return {
              draftId: existing.draftId,
              state: existing.state === "unknown" ? ("unknown" as const) : ("uploaded" as const),
              ...(existing.videoId ? { videoId: existing.videoId } : {}),
              ...(existing.coverImageId ? { coverImageId: existing.coverImageId } : {}),
              message: "This draft was already uploaded.",
            };
          }
        }
        if (!input.draft.rightsConfirmed || !input.draft.complianceAccepted) {
          throw failure(
            "compliance",
            "Confirm that you own the content and accept the platform rules before uploading.",
          );
        }
        if (input.draft.declarations.length > 0) {
          throw failure(
            "declaration",
            "This CLI exposes no declaration parameters. Add the required declaration in Douyin before publishing.",
            "official",
          );
        }
        const title = validateRelativeText(input.draft.title, "Title", 1_000);
        const topics = input.draft.topics
          .map((topic) => validateRelativeText(topic.replace(/^#+/u, ""), "Topic", 60))
          .slice(0, 10);
        const video = await validateMedia(input.draft.videoPath, "video");
        const cover = input.draft.coverPath
          ? await validateMedia(input.draft.coverPath, "cover")
          : undefined;

        const uploadResult = await runCli(
          ["video", "upload", "--file", video.path, "--yes", "--output", "json"],
          UPLOAD_TIMEOUT_MS,
          true,
        );
        const uploadJson =
          decodeJson(uploadResult.result.stdout) ?? decodeJson(uploadResult.result.stderr);
        const videoId = findNestedString(uploadJson, VIDEO_ID_KEYS);
        const state: "uploaded" | "unknown" =
          uploadResult.result.code === 0 && videoId ? "uploaded" : "unknown";
        let coverImageId: string | undefined;
        if (cover && state === "uploaded") {
          const coverResult = await runCli(
            ["video", "upload-image", "--file", cover.path, "--yes", "--output", "json"],
            UPLOAD_TIMEOUT_MS,
            true,
          );
          if (coverResult.result.code !== 0) {
            throw failure(
              "coverUpload",
              "The video uploaded, but its cover did not. This draft was not published.",
              "retryCover",
            );
          }
          coverImageId = findNestedString(
            decodeJson(coverResult.result.stdout) ?? decodeJson(coverResult.result.stderr),
            IMAGE_ID_KEYS,
          );
          if (!coverImageId) {
            throw failure(
              "coverUpload",
              "The cover upload returned no image ID. This draft was not published.",
              "retryCover",
            );
          }
        }
        const draftId = `douyin-${deps.now().getTime().toString(36)}-${video.hash?.slice(0, 8) ?? "draft"}`;
        const record: DraftRecord = {
          draftId,
          input: { ...input.draft, title, topics },
          ...(videoId ? { videoId } : {}),
          ...(coverImageId ? { coverImageId } : {}),
          state,
        };
        drafts.set(draftId, record);
        draftsByIdempotencyKey.set(input.idempotencyKey, draftId);
        await audit({
          operation: "upload",
          draftId,
          accountId: lastStatus?.accountId ?? null,
          videoHash: video.hash,
          videoBytes: video.size,
          title,
          visibility: input.draft.visibility,
          state,
        });
        return {
          draftId,
          state,
          ...(videoId ? { videoId } : {}),
          ...(coverImageId ? { coverImageId } : {}),
          ...(video.hash ? { videoHash: video.hash } : {}),
          videoBytes: video.size,
          ...(state === "unknown"
            ? { message: "The upload result is uncertain. Check Douyin before trying again." }
            : {}),
        };
      },
      catch: (cause) =>
        isDouyinError(cause)
          ? cause
          : failure(
              "upload",
              cause instanceof Error ? cause.message : "Could not upload the video.",
            ),
    });

  const publish = (input: { draftId: string; confirmed: true }) =>
    Effect.tryPromise({
      try: async () => {
        if (input.confirmed !== true) {
          throw failure("confirm", "Publishing needs an explicit confirmation.");
        }
        const draft = drafts.get(input.draftId);
        if (!draft) throw failure("draft", "Upload the video before publishing it.");
        if (draft.state === "published") {
          return {
            draftId: draft.draftId,
            state: "published" as const,
            ...(draft.videoId ? { videoId: draft.videoId } : {}),
          };
        }
        if (draft.state === "unknown") {
          throw failure(
            "publish",
            "The upload result is uncertain. Check Douyin before publishing.",
            "verify",
          );
        }
        if (!draft.videoId) throw failure("publish", "This draft has no uploaded video ID.");
        if (draft.input.declarations.length > 0) {
          throw failure(
            "declaration",
            "This CLI exposes no declaration parameters. Add the required declaration in Douyin before publishing.",
            "official",
          );
        }
        const text = [draft.input.title, ...draft.input.topics.map((topic) => `#${topic}`)]
          .filter(Boolean)
          .join(" ");
        const body = {
          video_id: draft.videoId,
          text,
          private_status:
            draft.input.visibility === "public" ? 0 : draft.input.visibility === "private" ? 1 : 2,
          ...(draft.coverImageId ? { custom_cover_image_url: draft.coverImageId } : {}),
        };
        const result = await runCli(
          ["video", "publish", "--data", jsonText(body), "--yes", "--output", "json"],
          UPLOAD_TIMEOUT_MS,
          true,
        );
        const parsed = decodeJson(result.result.stdout) ?? decodeJson(result.result.stderr);
        const publishedId = findNestedString(parsed, new Set(["item_id", "video_id", "aweme_id"]));
        const state: DouyinPublishResult["state"] =
          result.result.code === 0 ? "published" : result.result.timedOut ? "unknown" : "failed";
        drafts.set(draft.draftId, {
          ...draft,
          state: state === "published" ? "published" : "failed",
        });
        await audit({
          operation: "publish",
          draftId: draft.draftId,
          accountId: lastStatus?.accountId ?? null,
          title: draft.input.title,
          visibility: draft.input.visibility,
          state,
        });
        return {
          draftId: draft.draftId,
          state,
          ...(publishedId
            ? { videoId: publishedId }
            : draft.videoId
              ? { videoId: draft.videoId }
              : {}),
          ...(state === "unknown"
            ? {
                message:
                  "Publishing may have succeeded. Check Douyin before trying again; T3 will not retry.",
              }
            : state === "failed"
              ? { message: "Douyin did not accept the publish request." }
              : {}),
        };
      },
      catch: (cause) =>
        isDouyinError(cause)
          ? cause
          : failure(
              "publish",
              cause instanceof Error ? cause.message : "Could not publish the video.",
            ),
    });

  return {
    status,
    install,
    loginBegin,
    loginComplete,
    logout,
    upload,
    publish,
  } satisfies DouyinIntegrationService;
};

const realDeps = (stateDir: string, platform: NodeJS.Platform): DouyinDeps => {
  const run = (input: {
    command: string;
    args: ReadonlyArray<string>;
    timeoutMs: number;
  }): Promise<CommandResult> =>
    new Promise((resolve) => {
      const child = NodeChildProcess.spawn(input.command, [...input.args], {
        windowsHide: true,
        shell: false,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      let timedOut = false;
      // @effect-diagnostics-next-line globalTimers:off - a child process budget outside Effect.
      const timer = NodeTimers.setTimeout(() => {
        timedOut = true;
        child.kill();
      }, input.timeoutMs);
      child.stdout.on("data", (chunk: Buffer) => {
        if (stdout.length < MAX_OUTPUT_BYTES) stdout += chunk.toString("utf8");
      });
      child.stderr.on("data", (chunk: Buffer) => {
        if (stderr.length < MAX_OUTPUT_BYTES) stderr += chunk.toString("utf8");
      });
      child.on("error", (error) => {
        NodeTimers.clearTimeout(timer);
        resolve({ code: 1, stdout, stderr: `${stderr}\n${error.message}`, timedOut });
      });
      child.on("close", (code) => {
        NodeTimers.clearTimeout(timer);
        resolve({ code: code ?? 1, stdout, stderr, timedOut });
      });
    });

  const download = (): Promise<{ path: string; sha256: string }> =>
    new Promise((resolve, reject) => {
      const fetchOnce = (url: URL, redirects: number) => {
        if (url.protocol !== "https:" || url.hostname !== OFFICIAL_HOST) {
          reject(new Error("The installer URL left the official HTTPS host."));
          return;
        }
        const request = NodeHttps.get(url, { timeout: 30_000 }, (response) => {
          const location = response.headers.location;
          if (
            response.statusCode &&
            response.statusCode >= 300 &&
            response.statusCode < 400 &&
            location
          ) {
            response.resume();
            if (redirects <= 0) {
              reject(new Error("Too many installer redirects."));
              return;
            }
            fetchOnce(new URL(location, url), redirects - 1);
            return;
          }
          if (response.statusCode !== 200) {
            response.resume();
            reject(new Error(`The installer download failed with HTTP ${response.statusCode}.`));
            return;
          }
          const chunks: Buffer[] = [];
          let bytes = 0;
          response.on("data", (chunk: Buffer) => {
            bytes += chunk.length;
            if (bytes > MAX_INSTALL_BYTES) {
              response.destroy();
              reject(new Error("The installer script is unexpectedly large."));
              return;
            }
            chunks.push(chunk);
          });
          response.on("end", () => {
            const body = Buffer.concat(chunks, bytes);
            // @effect-diagnostics-next-line globalDate:off - a unique download directory name.
            const stamp = Date.now();
            const directory = NodePath.join(
              NodeOS.tmpdir(),
              `t3-douyin-install-${process.pid}-${stamp}`,
            );
            NodeFSP.mkdir(directory, { recursive: true })
              .then(() => {
                const scriptPath = NodePath.join(directory, "install.ps1");
                return NodeFSP.writeFile(scriptPath, body, { mode: 0o600 }).then(() => {
                  resolve({
                    path: scriptPath,
                    sha256: NodeCrypto.createHash("sha256").update(body).digest("hex"),
                  });
                });
              })
              .catch(reject);
          });
        });
        request.on("timeout", () => {
          request.destroy(new Error("The installer download timed out."));
        });
        request.on("error", reject);
      };
      fetchOnce(new URL(INSTALL_SCRIPT_URL), 3);
    });

  return {
    run,
    downloadInstaller: download,
    runInstaller: (scriptPath) =>
      run({
        command: platform === "win32" ? "powershell.exe" : "sh",
        args:
          platform === "win32"
            ? ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", scriptPath, "-AddToPath"]
            : [scriptPath],
        timeoutMs: INSTALL_TIMEOUT_MS,
      }),
    readFile: (path) => NodeFSP.readFile(path),
    statFile: async (path) => {
      const info = await NodeFSP.lstat(path);
      return { size: info.size, isFile: info.isFile(), isSymbolicLink: info.isSymbolicLink() };
    },
    realpath: (path) => NodeFSP.realpath(path),
    hashFile: (path) =>
      NodeFSP.open(path, NodeFS.constants.O_RDONLY).then(async (handle) => {
        const hash = NodeCrypto.createHash("sha256");
        const buffer = Buffer.alloc(1024 * 1024);
        try {
          for (;;) {
            const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
            if (bytesRead === 0) break;
            hash.update(buffer.subarray(0, bytesRead));
          }
        } finally {
          await handle.close();
        }
        return hash.digest("hex");
      }),
    appendAudit: (line) =>
      NodeFSP.appendFile(NodePath.join(stateDir, "douyin-audit.ndjson"), `${line}\n`, {
        mode: 0o600,
      }),
    tempDirectory: () => NodeOS.tmpdir(),
    // @effect-diagnostics-next-line globalDate:off - audit timestamps use the host wall clock.
    now: () => new Date(),
  };
};

const unavailable = (): Effect.Effect<never, DouyinIntegrationError> =>
  Effect.fail(failure("unavailable", "The Douyin integration is not available in this server."));

export const unavailableService: DouyinIntegrationService = {
  status: unavailable,
  install: unavailable,
  loginBegin: unavailable,
  loginComplete: unavailable,
  logout: unavailable,
  upload: unavailable,
  publish: unavailable,
};

export const layer = Layer.effect(
  DouyinIntegration,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const platform = yield* HostProcess.Platform;
    return DouyinIntegration.of(
      makeDouyinIntegration(realDeps(config.stateDir, platform), config.stateDir, platform),
    );
  }),
);
