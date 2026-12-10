import * as NodeOS from "node:os";

import {
  ChatAttachmentId,
  isProviderSendTurnSupportedImageMimeType,
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
  type ChatAttachment,
  type MuseActivityResult,
  type MuseCurrentWindowResult,
  type MuseThreadListResult,
  type MuseWindowListResult,
  type MuseWindowSummary,
  type ModelSelection,
  type ProviderInteractionMode,
  type ProviderOptionDescriptor,
  type RuntimeMode,
} from "@t3tools/contracts";

import {
  MUSE_DEFAULT_PUBLIC_KEY_FINGERPRINT,
  MUSE_DEFAULT_PUBLIC_KEY_X,
  musePublicKeyFingerprint,
  verifyMuseRequest,
} from "./MuseAuth.ts";

export const MUSE_DEFAULT_PORT = 3426;
export const MUSE_PATH_PREFIX = "/muse/v1";
const MUSE_MAX_BODY_BYTES = 256 * 1024;
const MUSE_MAX_ATTACHMENT_BODY_BYTES = 48 * 1024 * 1024;
const MUSE_MAX_ATTACHMENT_FILE_BYTES = 16 * 1024 * 1024;
const MUSE_MAX_ATTACHMENT_TOTAL_BYTES = 32 * 1024 * 1024;
const MUSE_MAX_ATTACHMENT_FILES = PROVIDER_SEND_TURN_MAX_ATTACHMENTS;
const MUSE_MAX_FOLDER_FILES = PROVIDER_SEND_TURN_MAX_ATTACHMENTS;
export const MUSE_MAX_CALLS_PER_MINUTE = 60;

/** The signed controller body budget grows only for routes that carry attachment bytes. */
export function museMaxBodyBytes(path: string): number {
  const route = path.startsWith(MUSE_PATH_PREFIX) ? path.slice(MUSE_PATH_PREFIX.length) : path;
  return route === "/attachments" ||
    route === "/threads" ||
    /^\/threads\/[^/]+\/(?:messages|switch-model)$/u.test(route)
    ? MUSE_MAX_ATTACHMENT_BODY_BYTES
    : MUSE_MAX_BODY_BYTES;
}

export interface MuseControllerCommand {
  readonly name: string;
  readonly method: "GET" | "POST" | "DELETE";
  readonly path: string;
  readonly usage: string;
  readonly description: string;
}

/**
 * The controller's own command surface. A Muse client can render this list instead of guessing
 * routes, and every entry is additionally protected by the same Ed25519 request signature.
 */
export const MUSE_COMMANDS: ReadonlyArray<MuseControllerCommand> = [
  {
    name: "capabilities",
    method: "GET",
    path: "/muse/v1/capabilities",
    usage: "capabilities",
    description: "List projects, provider instances, models, option descriptors and commands.",
  },
  {
    name: "threads",
    method: "GET",
    path: "/muse/v1/threads",
    usage: "threads",
    description:
      "List every project and thread with title, project, model, run status, visibility, archive/deletion state and last activity.",
  },
  {
    name: "windows",
    method: "GET",
    path: "/muse/v1/windows",
    usage: "windows",
    description:
      "List every project and window with title, project, model, run status, visibility, archive/deletion state, last activity and which window the user is currently in.",
  },
  {
    name: "current-window",
    method: "GET",
    path: "/muse/v1/windows/current",
    usage: "current-window",
    description:
      "Read the window the user is currently in (the most recently opened window), or null when no window is known.",
  },
  {
    name: "activity",
    method: "GET",
    path: "/muse/v1/activity",
    usage: "activity [--limit N] [--since ISO]",
    description:
      "List recent user and Muse controller operations as metadata-only records; never includes message text.",
  },
  {
    name: "upload-attachment",
    method: "POST",
    path: "/muse/v1/attachments",
    usage: "upload-attachment --name NAME --mime-type MIME --file PATH",
    description:
      "Upload one file as a pending attachment by sending its bytes as base64 dataBase64. Returns an attachment record to pass to send, create-thread or switch-model. Files are capped at 16 MiB, images at 10 MiB, and a message at 32 MiB; executables and installers are rejected.",
  },
  {
    name: "upload-folder",
    method: "POST",
    path: "/muse/v1/attachments",
    usage: "upload-folder FOLDER --files JSON",
    description:
      "Upload a folder as pending attachments. files is an array of { path, mimeType, dataBase64 }; every relative path is validated and kept in the attachment name. Up to 100 files and 32 MiB per folder.",
  },
  {
    name: "discard-attachment",
    method: "DELETE",
    path: "/muse/v1/attachments/ATTACHMENT",
    usage: "discard-attachment ATTACHMENT",
    description: "Discard one pending upload that was never sent.",
  },
  {
    name: "create-thread",
    method: "POST",
    path: "/muse/v1/threads",
    usage:
      "create-thread PROJECT --title TITLE --provider ID --model MODEL [--model-options JSON] [--message TEXT] [--attachments JSON]",
    description:
      "Create a new thread and optionally start its first message. attachments is the array returned by upload-attachment or upload-folder; a message may be empty when attachments are present.",
  },
  {
    name: "read",
    method: "GET",
    path: "/muse/v1/threads/THREAD",
    usage: "read THREAD",
    description: "Read thread progress, model selection, title, visibility and the latest message.",
  },
  {
    name: "wait",
    method: "GET",
    path: "/muse/v1/threads/THREAD/wait",
    usage: "wait THREAD [--timeout-ms N]",
    description: "Wait for a run to settle, need input, fail or time out.",
  },
  {
    name: "send",
    method: "POST",
    path: "/muse/v1/threads/THREAD/messages",
    usage: "send THREAD --message TEXT [--attachments JSON]",
    description:
      "Send a message using the thread's current model selection. attachments is the array returned by upload-attachment or upload-folder; text may be empty when attachments are present.",
  },
  {
    name: "switch-model",
    method: "POST",
    path: "/muse/v1/threads/THREAD/switch-model",
    usage:
      "switch-model THREAD --provider ID --model MODEL --model-options JSON [--message TEXT] [--attachments JSON]",
    description:
      "Switch a thread to a provider/model/options from capabilities. A queued run is retargeted in place so its original message runs once on the new model; an active or paused run is not interrupted and the new selection applies to its next turn. Optionally send one continuation message on the new model. attachments is the array returned by upload-attachment or upload-folder and requires a message. Options are used exactly as supplied; an omitted reasoning level means the provider default.",
  },
  {
    name: "interrupt",
    method: "POST",
    path: "/muse/v1/threads/THREAD/interrupt",
    usage: "interrupt THREAD",
    description: "Interrupt the thread's current run.",
  },
  {
    name: "update-status",
    method: "GET",
    path: "/muse/v1/update",
    usage: "update-status",
    description:
      "Read the T3 Code desktop app update state: current version, whether a newer build is offered or downloaded, download percentage and the last update message.",
  },
  {
    name: "update-restart",
    method: "POST",
    path: "/muse/v1/update/restart",
    usage: "update-restart",
    description:
      "Download the newest T3 Code desktop update when needed, then restart the app to install it. The response is accepted before the restart; poll update-status for progress.",
  },
];

export interface MuseModelOption {
  readonly id: string;
  readonly value: string | boolean;
}

export interface MuseCapabilities {
  readonly projects: ReadonlyArray<{
    readonly projectId: string;
    readonly title: string;
    readonly workspaceRoot: string;
  }>;
  readonly providers: ReadonlyArray<{
    readonly providerInstanceId: string;
    readonly driver: string;
    readonly displayName: string;
    readonly models: ReadonlyArray<{
      readonly slug: string;
      readonly name: string;
      readonly optionDescriptors?: ReadonlyArray<ProviderOptionDescriptor>;
    }>;
    readonly usageLimits: "available" | "unavailable";
  }>;
  readonly commands: ReadonlyArray<MuseControllerCommand>;
}

export interface MuseThreadProgress {
  readonly threadId: string;
  readonly projectId: string;
  readonly title: string;
  readonly archivedAt: string | null;
  readonly deletedAt: string | null;
  /** True only when the thread normally appears in its project's sidebar. */
  readonly visible: boolean;
  readonly modelSelection: ModelSelection | null;
  readonly run: { readonly status: string; readonly ordinal: number } | null;
  readonly waitingFor: "approval" | "input" | null;
  readonly error: string | null;
  readonly latestMessage: string | null;
}

export interface MuseSwitchModelResult {
  readonly threadId: string;
  readonly projectId: string;
  readonly title: string;
  readonly visible: boolean;
  readonly previousModelSelection: ModelSelection | null;
  readonly modelSelection: ModelSelection;
  /** Where the new selection takes effect: immediately, on a queued run, or on a later turn. */
  readonly appliesTo: "immediate" | "queuedRun" | "nextTurn";
  /** Queued runs whose message and model were retargeted in place. */
  readonly switchedRunIds: ReadonlyArray<string>;
  readonly messageSent: boolean;
  readonly run: { readonly status: string; readonly ordinal: number } | null;
  readonly messageCount: number;
  readonly runCount: number;
}

export interface MuseUpdateStatus {
  /** False when this host was not started by the T3 Code desktop app. */
  readonly supported: boolean;
  readonly currentVersion: string;
  /** Desktop update status, or "unavailable" when this host cannot report one. */
  readonly status: string;
  readonly updateAvailable: boolean;
  readonly availableVersion: string | null;
  readonly downloadedVersion: string | null;
  /** 0-100 while downloading, otherwise null. */
  readonly downloadPercent: number | null;
  readonly checkedAt: string | null;
  readonly message: string | null;
}

export interface MuseUpdateRestartResult {
  readonly accepted: true;
}

export interface MuseAttachmentUploadFile {
  readonly type: "image" | "file";
  readonly name: string;
  readonly mimeType: string;
  readonly bytes: Uint8Array;
}

export interface MuseGateway {
  readonly capabilities: () => Promise<MuseCapabilities>;
  readonly listThreads: () => Promise<MuseThreadListResult>;
  readonly listWindows: () => Promise<MuseWindowListResult>;
  readonly currentWindow: () => Promise<MuseWindowSummary | null>;
  readonly listActivity: (input?: {
    readonly limit?: number | undefined;
    readonly since?: string | undefined;
  }) => Promise<MuseActivityResult>;
  readonly createThread: (input: {
    readonly clientRequestId: string;
    readonly projectId: string;
    readonly title: string;
    readonly providerInstanceId: string;
    readonly model: string;
    readonly runtimeMode: RuntimeMode;
    readonly interactionMode: ProviderInteractionMode;
    readonly message: string;
    readonly attachments: ReadonlyArray<ChatAttachment>;
    readonly modelOptions?: ReadonlyArray<MuseModelOption> | undefined;
  }) => Promise<{ readonly threadId: string }>;
  readonly readThread: (threadId: string) => Promise<MuseThreadProgress>;
  readonly sendMessage: (
    threadId: string,
    text: string,
    attachments: ReadonlyArray<ChatAttachment>,
  ) => Promise<void>;
  readonly switchModel: (input: {
    readonly threadId: string;
    readonly providerInstanceId: string;
    readonly model: string;
    readonly modelOptions: ReadonlyArray<MuseModelOption>;
    readonly message?: string | undefined;
    readonly attachments?: ReadonlyArray<ChatAttachment> | undefined;
  }) => Promise<MuseSwitchModelResult>;
  readonly interrupt: (threadId: string) => Promise<void>;
  readonly getUpdateStatus: () => Promise<MuseUpdateStatus>;
  readonly restartUpdate: () => Promise<MuseUpdateRestartResult>;
  readonly storeAttachments: (
    files: ReadonlyArray<MuseAttachmentUploadFile>,
  ) => Promise<ReadonlyArray<ChatAttachment>>;
  readonly discardAttachment: (attachmentId: string) => Promise<void>;
}

export interface MuseControllerConfig {
  readonly enabled: boolean;
  readonly port: number;
  readonly publicKeyX: string;
}

export type MuseControllerFailureKind =
  | "notReached"
  | "signature"
  | "portInUse"
  | "addressChanged"
  | "binding"
  | "request"
  | "internal";

export interface MuseControllerStatus {
  readonly enabled: boolean;
  readonly listening: boolean;
  readonly port: number;
  readonly address?: string;
  readonly publicKeyFingerprint: string;
  readonly lastCallAt?: string;
  readonly lastSuccessAt?: string;
  readonly lastFailureAt?: string;
  readonly lastFailureKind?: MuseControllerFailureKind;
  readonly lastFailureMessage?: string;
  readonly reachable?: boolean;
  readonly healthCheckedAt?: string;
  readonly healthError?: string;
  readonly recoveredAt?: string;
  readonly addressChangedFrom?: string;
  readonly portChangedFrom?: number;
  readonly error?: string;
}

export const MUSE_DEFAULT_CONFIG: MuseControllerConfig = {
  enabled: false,
  port: MUSE_DEFAULT_PORT,
  publicKeyX: MUSE_DEFAULT_PUBLIC_KEY_X,
};

export function defaultMuseStatus(): MuseControllerStatus {
  return {
    enabled: false,
    listening: false,
    port: MUSE_DEFAULT_PORT,
    publicKeyFingerprint: MUSE_DEFAULT_PUBLIC_KEY_FINGERPRINT,
  };
}

export function museFingerprint(publicKeyX: string): string {
  return publicKeyX === MUSE_DEFAULT_PUBLIC_KEY_X
    ? MUSE_DEFAULT_PUBLIC_KEY_FINGERPRINT
    : musePublicKeyFingerprint(publicKeyX);
}

/** Only a Tailscale (100.64.0.0/10) IPv4 address is ever bound; 0.0.0.0 is never returned. */
export function pickTailscaleAddress(
  interfaces: NodeJS.Dict<
    ReadonlyArray<{ readonly family: string; readonly address: string }>
  > = NodeOS.networkInterfaces(),
): string | undefined {
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      if (entry.family !== "IPv4") continue;
      const octets = entry.address.split(".").map(Number);
      if (octets[0] === 100 && octets[1] !== undefined && octets[1] >= 64 && octets[1] <= 127) {
        return entry.address;
      }
    }
  }
  return undefined;
}

export interface MuseRequestInput {
  readonly method: string;
  readonly path: string;
  readonly query: URLSearchParams;
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly body: string;
}

export interface MuseRequestResult {
  readonly status: number;
  readonly body: unknown;
}

/**
 * A structured failure a gateway raises before or during dispatch: an unknown or disabled
 * provider, an unavailable model (with the selectable ones as a hint), or a rejected launch.
 * `handleMuseRequest` maps it to a stable status/code instead of a generic 500. It crosses the
 * plain-Promise HTTP boundary and is caught there, not carried in the Effect failure channel.
 */
// @effect-diagnostics-next-line extendsNativeError:off - thrown and caught in the plain-Promise gateway.
export class MuseGatewayError extends Error {
  readonly code: string;
  readonly hint: string | undefined;
  readonly status: number;
  readonly details: unknown;
  constructor(code: string, message: string, hint?: string, status = 409, details?: unknown) {
    super(message);
    this.name = "MuseGatewayError";
    this.code = code;
    this.hint = hint;
    this.status = status;
    this.details = details;
  }
}

const errorBody = (code: string, message: string, hint?: string, details?: unknown) => ({
  error: {
    code,
    message,
    ...(hint ? { hint } : {}),
    ...(details === undefined ? {} : { details }),
  },
});

function parseModelOptions(
  raw: unknown,
): { readonly ok: true; readonly value: ReadonlyArray<MuseModelOption> } | { readonly ok: false } {
  if (raw === undefined) return { ok: true, value: [] };
  if (!Array.isArray(raw) || raw.length > 32) return { ok: false };
  const result: Array<MuseModelOption> = [];
  for (const entry of raw) {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return { ok: false };
    const record = entry as Record<string, unknown>;
    const id = typeof record.id === "string" ? record.id.trim() : "";
    const value =
      typeof record.value === "string"
        ? record.value.trim()
        : typeof record.value === "boolean"
          ? record.value
          : undefined;
    if (id.length === 0 || id.length > 128 || value === "" || value === undefined)
      return { ok: false };
    result.push({ id, value });
  }
  return { ok: true, value: result };
}

const MUSE_MAX_ATTACHMENT_NAME_CHARS = 255;
const MUSE_MAX_FOLDER_PATH_CHARS = 500;
const MUSE_MAX_FOLDER_PATH_DEPTH = 20;
const MUSE_INVALID_FILE_NAME_CHARS = /[<>:"/\\|?*\u0000-\u001f\u007f]/u;
const MUSE_WINDOWS_RESERVED_FILE_NAME = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/iu;
const MUSE_BLOCKED_ATTACHMENT_EXTENSIONS = new Set([
  ".app",
  ".com",
  ".cpl",
  ".deb",
  ".dll",
  ".dmg",
  ".exe",
  ".hta",
  ".img",
  ".iso",
  ".jar",
  ".lnk",
  ".msc",
  ".msi",
  ".msp",
  ".mst",
  ".pif",
  ".pkg",
  ".reg",
  ".rpm",
  ".scr",
  ".sys",
  ".vbe",
  ".vbs",
  ".vhd",
  ".vhdx",
  ".vmdk",
  ".wsf",
  ".wsh",
]);

interface MuseParsedAttachments {
  readonly files: ReadonlyArray<MuseAttachmentUploadFile>;
  readonly references: ReadonlyArray<ChatAttachment>;
}

function invalidAttachment(message: string, hint?: string): MuseGatewayError {
  return new MuseGatewayError("invalidAttachment", message, hint, 400);
}

function assertMuseFileName(raw: string, description = "Attachment"): string {
  const name = raw.trim();
  if (name.length === 0 || name.length > MUSE_MAX_ATTACHMENT_NAME_CHARS) {
    throw invalidAttachment(
      `${description} name must be 1-${MUSE_MAX_ATTACHMENT_NAME_CHARS} characters.`,
    );
  }
  if (
    name === "." ||
    name === ".." ||
    MUSE_INVALID_FILE_NAME_CHARS.test(name) ||
    MUSE_WINDOWS_RESERVED_FILE_NAME.test(name)
  ) {
    throw invalidAttachment(
      `${description} name must be a plain file name.`,
      "Folder separators, drive letters, control characters, and Windows-reserved names are not accepted.",
    );
  }
  return name;
}

function assertMuseDisplayName(raw: string): string {
  const name = raw.trim();
  if (name.length === 0 || name.length > MUSE_MAX_ATTACHMENT_NAME_CHARS) {
    throw invalidAttachment(
      `Attachment name must be 1-${MUSE_MAX_ATTACHMENT_NAME_CHARS} characters.`,
    );
  }
  const segments = name.split("/");
  if (segments.some((segment) => segment.length === 0)) {
    throw invalidAttachment("Attachment name contains an empty path segment.");
  }
  for (const segment of segments) assertMuseFileName(segment, "Attachment path segment");
  return name;
}

function normalizeMuseFolderPath(raw: string): string {
  const value = raw.trim().replaceAll("\\", "/");
  if (value.length === 0 || value.length > MUSE_MAX_FOLDER_PATH_CHARS) {
    throw invalidAttachment(`Folder file path must be 1-${MUSE_MAX_FOLDER_PATH_CHARS} characters.`);
  }
  if (
    value.startsWith("/") ||
    value.startsWith("//") ||
    /^[A-Za-z]:/u.test(value) ||
    value.includes("\u0000")
  ) {
    throw invalidAttachment(
      "Folder file path must be relative to the uploaded folder.",
      "Absolute paths, drive letters, UNC paths and traversal are not accepted.",
    );
  }
  const segments = value.split("/");
  if (segments.length > MUSE_MAX_FOLDER_PATH_DEPTH) {
    throw invalidAttachment(
      `Folder paths may be at most ${MUSE_MAX_FOLDER_PATH_DEPTH} levels deep.`,
    );
  }
  return segments
    .map((segment) => {
      if (segment === "." || segment === "..") {
        throw invalidAttachment(
          "Folder file path must stay inside the uploaded folder.",
          "Remove '.' and '..' path segments.",
        );
      }
      return assertMuseFileName(segment, "Folder path segment");
    })
    .join("/");
}

function normalizeMuseMimeType(raw: unknown): string {
  const mimeType = typeof raw === "string" ? raw.trim().toLowerCase() : "application/octet-stream";
  if (mimeType.length === 0 || mimeType.length > 100 || /[\u0000-\u001f\u007f]/u.test(mimeType)) {
    throw invalidAttachment("Attachment mimeType must be 1-100 printable characters.");
  }
  return mimeType;
}

function museAttachmentExtension(name: string): string {
  const index = name.lastIndexOf(".");
  return index <= 0 || index === name.length - 1 ? "" : name.slice(index).toLowerCase();
}

function assertMuseAttachmentMetadata(input: {
  readonly type: "image" | "file";
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly limit: number;
}): void {
  if (
    !Number.isSafeInteger(input.sizeBytes) ||
    input.sizeBytes < 1 ||
    input.sizeBytes > input.limit
  ) {
    throw new MuseGatewayError(
      "attachmentTooLarge",
      `Attachment '${input.name}' must be between 1 byte and ${Math.floor(input.limit / (1024 * 1024))} MiB.`,
      undefined,
      413,
    );
  }
  if (input.type === "image" && !isProviderSendTurnSupportedImageMimeType(input.mimeType)) {
    throw new MuseGatewayError(
      "attachmentTypeBlocked",
      `Image '${input.name}' must be a PNG, JPEG, GIF, or WebP file.`,
      undefined,
      400,
    );
  }
  if (input.type === "file") {
    const extension = museAttachmentExtension(input.name);
    if (extension.length > 0 && MUSE_BLOCKED_ATTACHMENT_EXTENSIONS.has(extension)) {
      throw new MuseGatewayError(
        "attachmentTypeBlocked",
        `Files of type '${extension}' are not accepted.`,
        "Send source, text, document, image, audio, video, or archive files instead of executables or installers.",
        400,
      );
    }
  }
}

function decodeMuseBase64(raw: unknown): Uint8Array {
  if (typeof raw !== "string") {
    throw invalidAttachment("dataBase64 is required for inline attachments.");
  }
  const value = raw.replace(/\s+/gu, "");
  if (value.length === 0 || value.length > 64 * 1024 * 1024) {
    throw invalidAttachment("dataBase64 must contain 1-64 MiB of base64 characters.");
  }
  const normalized = value.replaceAll("-", "+").replaceAll("_", "/");
  if (normalized.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/u.test(normalized)) {
    throw invalidAttachment("dataBase64 is not valid base64.");
  }
  const bytes = Buffer.from(normalized, "base64");
  if (bytes.byteLength === 0) throw invalidAttachment("Attachment content must not be empty.");
  return new Uint8Array(bytes);
}

function museAttachmentType(raw: unknown, mimeType: string): "image" | "file" {
  if (raw === "image") return "image";
  if (raw === "file" || raw === undefined) {
    return isProviderSendTurnSupportedImageMimeType(mimeType) ? "image" : "file";
  }
  throw invalidAttachment("Attachment type must be 'image' or 'file'.");
}

function parseInlineMuseAttachment(
  record: Record<string, unknown>,
  forcedName?: string,
): MuseAttachmentUploadFile {
  const mimeType = normalizeMuseMimeType(record.mimeType);
  const type = museAttachmentType(record.type, mimeType);
  const name =
    forcedName === undefined
      ? assertMuseFileName(typeof record.name === "string" ? record.name : "")
      : assertMuseDisplayName(forcedName);
  const bytes = decodeMuseBase64(record.dataBase64);
  assertMuseAttachmentMetadata({
    type,
    name,
    mimeType,
    sizeBytes: bytes.byteLength,
    limit: type === "image" ? PROVIDER_SEND_TURN_MAX_IMAGE_BYTES : MUSE_MAX_ATTACHMENT_FILE_BYTES,
  });
  return { type, name, mimeType, bytes };
}

function parseMuseFolderAttachment(
  record: Record<string, unknown>,
): ReadonlyArray<MuseAttachmentUploadFile> {
  const folderName = assertMuseFileName(
    typeof record.name === "string" ? record.name : "",
    "Folder",
  );
  const rawFiles = record.files;
  if (
    !Array.isArray(rawFiles) ||
    rawFiles.length === 0 ||
    rawFiles.length > MUSE_MAX_FOLDER_FILES
  ) {
    throw invalidAttachment(`A folder must contain 1-${MUSE_MAX_FOLDER_FILES} files.`);
  }
  return rawFiles.map((rawFile) => {
    if (typeof rawFile !== "object" || rawFile === null || Array.isArray(rawFile)) {
      throw invalidAttachment("Every folder entry must be an object with path and dataBase64.");
    }
    const file = rawFile as Record<string, unknown>;
    const path = normalizeMuseFolderPath(typeof file.path === "string" ? file.path : "");
    return parseInlineMuseAttachment(file, `${folderName}/${path}`);
  });
}

function parseMuseAttachmentReference(record: Record<string, unknown>): ChatAttachment {
  const id = typeof record.id === "string" ? record.id.trim() : "";
  if (!/^[A-Za-z0-9_-]{1,128}$/u.test(id) || !id.toLowerCase().startsWith("pending-")) {
    throw invalidAttachment(
      "Attachment references must be pending upload ids.",
      "Upload files first with upload-attachment, then pass the returned attachment records.",
    );
  }
  const mimeType = normalizeMuseMimeType(record.mimeType);
  const type = record.type === "image" ? "image" : record.type === "file" ? "file" : null;
  if (type === null) throw invalidAttachment("Attachment type must be 'image' or 'file'.");
  const name = assertMuseDisplayName(typeof record.name === "string" ? record.name : "");
  const sizeBytes = Number(record.sizeBytes);
  assertMuseAttachmentMetadata({
    type,
    name,
    mimeType,
    sizeBytes,
    limit: type === "image" ? PROVIDER_SEND_TURN_MAX_IMAGE_BYTES : MUSE_MAX_ATTACHMENT_FILE_BYTES,
  });
  return { type, id: ChatAttachmentId.make(id), name, mimeType, sizeBytes };
}

function parseMuseAttachments(raw: unknown): MuseParsedAttachments {
  if (raw === undefined || raw === null) return { files: [], references: [] };
  if (!Array.isArray(raw)) {
    throw invalidAttachment("attachments must be an array.");
  }
  if (raw.length > MUSE_MAX_ATTACHMENT_FILES) {
    throw invalidAttachment(
      `A message can carry at most ${MUSE_MAX_ATTACHMENT_FILES} attachments.`,
    );
  }
  const files: Array<MuseAttachmentUploadFile> = [];
  const references: Array<ChatAttachment> = [];
  let totalBytes = 0;
  for (const rawEntry of raw) {
    if (typeof rawEntry !== "object" || rawEntry === null || Array.isArray(rawEntry)) {
      throw invalidAttachment("Every attachment must be an object.");
    }
    const entry = rawEntry as Record<string, unknown>;
    const entryFiles =
      entry.type === "folder" || Array.isArray(entry.files)
        ? parseMuseFolderAttachment(entry)
        : typeof entry.dataBase64 === "string"
          ? [parseInlineMuseAttachment(entry)]
          : [];
    if (entryFiles.length > 0) {
      files.push(...entryFiles);
      for (const file of entryFiles) totalBytes += file.bytes.byteLength;
    } else {
      references.push(parseMuseAttachmentReference(entry));
    }
  }
  if (files.length + references.length > MUSE_MAX_ATTACHMENT_FILES) {
    throw invalidAttachment(
      `A message can carry at most ${MUSE_MAX_ATTACHMENT_FILES} attachments.`,
    );
  }
  if (totalBytes > MUSE_MAX_ATTACHMENT_TOTAL_BYTES) {
    throw new MuseGatewayError(
      "attachmentsTooLarge",
      `Attachments total ${Math.floor(MUSE_MAX_ATTACHMENT_TOTAL_BYTES / (1024 * 1024))} MiB at most.`,
      "Remove files or split the message.",
      413,
    );
  }
  return { files, references };
}

/** A standalone upload request accepts one file, a folder object, or an attachments array. */
function parseMuseUploadBody(body: string): ReadonlyArray<MuseAttachmentUploadFile> {
  const parsed = JSON.parse(body) as unknown;
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw invalidAttachment("Upload body must be an object.");
  }
  const record = parsed as Record<string, unknown>;
  const list = Array.isArray(record.attachments)
    ? record.attachments
    : typeof record.folder === "object" && record.folder !== null && !Array.isArray(record.folder)
      ? [record.folder]
      : [record];
  const result = parseMuseAttachments(list);
  if (result.references.length > 0) {
    throw invalidAttachment(
      "Upload requests must include dataBase64 for every file.",
      "Use upload-attachment for files, then pass the returned attachment records to send.",
    );
  }
  return result.files;
}

async function storeMuseParsedAttachments(
  parsed: MuseParsedAttachments,
  gateway: MuseGateway,
): Promise<ReadonlyArray<ChatAttachment>> {
  const stored = parsed.files.length === 0 ? [] : await gateway.storeAttachments(parsed.files);
  if (stored.length !== parsed.files.length) {
    throw new MuseGatewayError(
      "attachmentStoreFailed",
      "The controller did not store every attachment.",
      undefined,
      502,
    );
  }
  return [...stored, ...parsed.references];
}

export async function handleMuseRequest(input: {
  readonly request: MuseRequestInput;
  readonly config: MuseControllerConfig;
  readonly gateway: MuseGateway;
  readonly seenNonces: Map<string, number>;
  readonly idempotency: Map<string, string>;
  readonly nowMs: number;
  readonly audit: (line: Record<string, unknown>) => Promise<void>;
}): Promise<MuseRequestResult> {
  if (!input.config.enabled) {
    return { status: 403, body: errorBody("disabled", "The Muse controller is disabled.") };
  }
  if (Buffer.byteLength(input.request.body, "utf8") > museMaxBodyBytes(input.request.path)) {
    return { status: 413, body: errorBody("bodyTooLarge", "Request body is too large.") };
  }
  const auth = verifyMuseRequest({
    request: {
      timestamp: input.request.headers["x-muse-timestamp"],
      nonce: input.request.headers["x-muse-nonce"],
      signature: input.request.headers["x-muse-signature"],
      method: input.request.method,
      path: input.request.path,
      body: input.request.body,
    },
    publicKeyX: input.config.publicKeyX,
    nowMs: input.nowMs,
    seenNonces: input.seenNonces,
  });
  if (!auth.ok) {
    await input.audit({ action: "auth", result: "denied", error: auth.reason });
    return {
      status: 401,
      body: errorBody("unauthorized", "Signature is missing, invalid, expired, or replayed."),
    };
  }
  const route = input.request.path.startsWith(MUSE_PATH_PREFIX)
    ? input.request.path.slice(MUSE_PATH_PREFIX.length)
    : input.request.path;
  const audit = (line: Record<string, unknown>) => input.audit({ ...line, path: route });
  try {
    if (input.request.method === "GET" && route === "/capabilities") {
      return { status: 200, body: await input.gateway.capabilities() };
    }
    if (input.request.method === "GET" && route === "/update") {
      return { status: 200, body: await input.gateway.getUpdateStatus() };
    }
    if (input.request.method === "POST" && route === "/update/restart") {
      const restarted = await input.gateway.restartUpdate();
      await audit({ action: "update.restart", result: "accepted" });
      return { status: 202, body: restarted };
    }
    if (input.request.method === "GET" && route === "/threads") {
      return { status: 200, body: await input.gateway.listThreads() };
    }
    if (input.request.method === "GET" && route === "/windows") {
      return { status: 200, body: await input.gateway.listWindows() };
    }
    if (
      input.request.method === "GET" &&
      (route === "/windows/current" || route === "/current-window")
    ) {
      const body: MuseCurrentWindowResult = { window: await input.gateway.currentWindow() };
      return { status: 200, body };
    }
    if (input.request.method === "GET" && route === "/activity") {
      const rawLimit = Number(input.request.query.get("limit") ?? "200");
      const limit = Number.isFinite(rawLimit)
        ? Math.min(Math.max(Math.trunc(rawLimit), 1), 1_000)
        : 200;
      const since = input.request.query.get("since") ?? undefined;
      return {
        status: 200,
        body: await input.gateway.listActivity({
          limit,
          ...(since === undefined ? {} : { since }),
        }),
      };
    }
    if (input.request.method === "POST" && route === "/attachments") {
      const files = parseMuseUploadBody(input.request.body);
      const attachments = await input.gateway.storeAttachments(files);
      await audit({ action: "attachment.upload", result: String(attachments.length) });
      return { status: 201, body: { attachments } };
    }
    const attachmentDiscard = /^\/attachments\/([^/]+)$/u.exec(route);
    if (input.request.method === "DELETE" && attachmentDiscard) {
      let attachmentId: string;
      try {
        attachmentId = decodeURIComponent(attachmentDiscard[1]!);
      } catch {
        return {
          status: 400,
          body: errorBody("invalidAttachment", "attachmentId contains invalid percent encoding."),
        };
      }
      if (
        attachmentId.length === 0 ||
        attachmentId.length > 128 ||
        !/^[A-Za-z0-9_-]+$/u.test(attachmentId)
      ) {
        return {
          status: 400,
          body: errorBody("invalidAttachment", "attachmentId format is invalid."),
        };
      }
      await input.gateway.discardAttachment(attachmentId);
      await audit({ action: "attachment.discard", result: "discarded" });
      return { status: 200, body: { attachmentId, discarded: true } };
    }
    if (input.request.method === "POST" && route === "/threads") {
      const body = JSON.parse(input.request.body) as Record<string, unknown>;
      const clientRequestId = typeof body.clientRequestId === "string" ? body.clientRequestId : "";
      if (!/^[A-Za-z0-9_-]{8,128}$/u.test(clientRequestId)) {
        return {
          status: 400,
          body: errorBody("clientRequestId", "clientRequestId must be 8-128 URL-safe characters."),
        };
      }
      const existing = input.idempotency.get(clientRequestId);
      if (existing) return { status: 200, body: { threadId: existing, replayed: true } };
      const projectId = typeof body.projectId === "string" ? body.projectId : "";
      const title = typeof body.title === "string" ? body.title.trim() : "";
      const providerInstanceId =
        typeof body.providerInstanceId === "string" ? body.providerInstanceId : "";
      const model = typeof body.model === "string" ? body.model : "";
      const message = typeof body.message === "string" ? body.message : "";
      const parsedAttachments = parseMuseAttachments(body.attachments);
      const modelOptions = parseModelOptions(body.modelOptions);
      if (!modelOptions.ok) {
        return {
          status: 400,
          body: errorBody(
            "invalidModelOptions",
            "modelOptions must be an array of { id, value } entries with string/boolean values.",
          ),
        };
      }
      const attachmentCount = parsedAttachments.files.length + parsedAttachments.references.length;
      if (
        !projectId ||
        !title ||
        !providerInstanceId ||
        !model ||
        (!message.trim() && attachmentCount === 0)
      ) {
        return {
          status: 400,
          body: errorBody(
            "invalidRequest",
            "projectId, title, providerInstanceId and model are required; message is required unless attachments are present.",
          ),
        };
      }
      const attachments = await storeMuseParsedAttachments(parsedAttachments, input.gateway);
      const created = await input.gateway.createThread({
        clientRequestId,
        projectId,
        title,
        providerInstanceId,
        model,
        runtimeMode: "full-access",
        interactionMode: body.interactionMode === "plan" ? "plan" : "default",
        message,
        attachments,
        modelOptions: modelOptions.value,
      });
      input.idempotency.set(clientRequestId, created.threadId);
      await audit({
        action: "thread.create",
        projectId,
        providerInstanceId,
        model,
        threadId: created.threadId,
        result: "accepted",
      });
      return { status: 202, body: created };
    }
    const match = /^\/threads\/([^/]+?)(\/wait|\/messages|\/interrupt|\/switch-model)?$/u.exec(
      route,
    );
    if (match) {
      let threadId: string;
      try {
        threadId = decodeURIComponent(match[1]!);
      } catch {
        return {
          status: 400,
          body: errorBody("invalidThreadId", "threadId contains invalid percent encoding."),
        };
      }
      if (threadId.length === 0 || threadId.length > 256 || !/^[A-Za-z0-9:_-]+$/u.test(threadId)) {
        return {
          status: 400,
          body: errorBody("invalidThreadId", "threadId format is invalid."),
        };
      }
      const action = match[2] ?? "";
      if (input.request.method === "GET" && action === "") {
        return { status: 200, body: await input.gateway.readThread(threadId) };
      }
      if (input.request.method === "GET" && action === "/wait") {
        const raw = Number(input.request.query.get("timeoutMs") ?? "30000");
        const timeoutMs = Number.isFinite(raw) ? Math.min(Math.max(raw, 1_000), 60_000) : 30_000;
        const deadline = input.nowMs + timeoutMs;
        for (;;) {
          const progress = await input.gateway.readThread(threadId);
          const settled =
            progress.error !== null ||
            progress.waitingFor !== null ||
            progress.run === null ||
            ["completed", "failed", "cancelled", "interrupted"].includes(progress.run.status);
          // @effect-diagnostics-next-line globalDate:off - compares against the injected request clock.
          if (settled || Date.now() >= deadline) {
            return { status: 200, body: { ...progress, timedOut: !settled } };
          }
          // @effect-diagnostics-next-line globalTimers:off - paces polling of the injected gateway.
          await new Promise((resolve) => setTimeout(resolve, 1_000));
        }
      }
      if (input.request.method === "POST" && action === "/messages") {
        const body = JSON.parse(input.request.body) as Record<string, unknown>;
        const text = typeof body.text === "string" ? body.text.trim() : "";
        const parsedAttachments = parseMuseAttachments(body.attachments);
        const attachmentCount =
          parsedAttachments.files.length + parsedAttachments.references.length;
        if (!text && attachmentCount === 0) {
          return {
            status: 400,
            body: errorBody("invalidRequest", "text or attachments are required."),
          };
        }
        const attachments = await storeMuseParsedAttachments(parsedAttachments, input.gateway);
        await input.gateway.sendMessage(threadId, text, attachments);
        await audit({ action: "thread.send", threadId, result: "accepted" });
        return { status: 202, body: { threadId, accepted: true } };
      }
      if (input.request.method === "POST" && action === "/interrupt") {
        await input.gateway.interrupt(threadId);
        await audit({ action: "thread.interrupt", threadId, result: "accepted" });
        return { status: 202, body: { threadId, accepted: true } };
      }
      if (input.request.method === "POST" && action === "/switch-model") {
        const body = JSON.parse(input.request.body) as Record<string, unknown>;
        const providerInstanceId =
          typeof body.providerInstanceId === "string" ? body.providerInstanceId.trim() : "";
        const model = typeof body.model === "string" ? body.model.trim() : "";
        const parsedAttachments = parseMuseAttachments(body.attachments);
        const modelOptions = parseModelOptions(body.modelOptions);
        if (!modelOptions.ok) {
          return {
            status: 400,
            body: errorBody(
              "invalidModelOptions",
              "modelOptions must be an array of { id, value } entries with string/boolean values.",
            ),
          };
        }
        if (!providerInstanceId || !model) {
          return {
            status: 400,
            body: errorBody("invalidRequest", "providerInstanceId and model are required."),
          };
        }
        let message: string | undefined;
        if (body.message !== undefined) {
          if (typeof body.message !== "string" || body.message.trim().length === 0) {
            return {
              status: 400,
              body: errorBody(
                "invalidRequest",
                "message must be a non-empty string when it is provided.",
              ),
            };
          }
          message = body.message.trim();
        }
        const attachmentCount =
          parsedAttachments.files.length + parsedAttachments.references.length;
        if (attachmentCount > 0 && message === undefined) {
          return {
            status: 400,
            body: errorBody("invalidRequest", "message is required when attachments are provided."),
          };
        }
        const attachments = await storeMuseParsedAttachments(parsedAttachments, input.gateway);
        const switched = await input.gateway.switchModel({
          threadId,
          providerInstanceId,
          model,
          modelOptions: modelOptions.value,
          ...(message === undefined ? {} : { message }),
          ...(attachments.length === 0 ? {} : { attachments }),
        });
        await audit({
          action: "thread.switch-model",
          threadId,
          providerInstanceId,
          model,
          result: "accepted",
        });
        return { status: message === undefined ? 200 : 202, body: switched };
      }
    }
    return { status: 404, body: errorBody("notFound", "Unknown Muse controller route.") };
  } catch (cause) {
    if (cause instanceof SyntaxError) {
      await audit({ action: "request", result: "failed", error: "invalidJson" });
      return { status: 400, body: errorBody("invalidJson", "Request body must be valid JSON.") };
    }
    if (cause instanceof MuseGatewayError) {
      await audit({ action: "request", result: "failed", error: cause.code });
      return {
        status: cause.status,
        body: errorBody(cause.code, cause.message, cause.hint, cause.details),
      };
    }
    const message = cause instanceof Error ? cause.message : "The Muse controller request failed.";
    await audit({ action: "request", result: "failed", error: "requestFailed" });
    return { status: 500, body: errorBody("requestFailed", message) };
  }
}
