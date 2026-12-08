import * as NodeOS from "node:os";

import type {
  ChatAttachment,
  ModelSelection,
  ProviderInteractionMode,
  ProviderOptionDescriptor,
  RuntimeMode,
} from "@t3tools/contracts";

import {
  MUSE_DEFAULT_PUBLIC_KEY_FINGERPRINT,
  MUSE_DEFAULT_PUBLIC_KEY_X,
  musePublicKeyFingerprint,
  verifyMuseRequest,
} from "./MuseAuth.ts";

export const MUSE_DEFAULT_PORT = 3426;
export const MUSE_PATH_PREFIX = "/muse/v1";
export const MUSE_MAX_BODY_BYTES = 256 * 1024;
export const MUSE_MAX_CALLS_PER_MINUTE = 60;

export interface MuseControllerCommand {
  readonly name: string;
  readonly method: "GET" | "POST";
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
    name: "create-thread",
    method: "POST",
    path: "/muse/v1/threads",
    usage:
      "create-thread PROJECT --title TITLE --provider ID --model MODEL [--model-options JSON] [--message TEXT]",
    description: "Create a new thread and optionally start its first message.",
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
    usage: "send THREAD --message TEXT",
    description: "Send a message using the thread's current model selection.",
  },
  {
    name: "switch-model",
    method: "POST",
    path: "/muse/v1/threads/THREAD/switch-model",
    usage: "switch-model THREAD --provider ID --model MODEL --model-options JSON [--message TEXT]",
    description:
      "Switch an idle thread in place to a provider/model/options from capabilities, or switch and immediately send one continuation message on the new model. Options are used exactly as supplied; an omitted reasoning level means the provider default.",
  },
  {
    name: "interrupt",
    method: "POST",
    path: "/muse/v1/threads/THREAD/interrupt",
    usage: "interrupt THREAD",
    description: "Interrupt the thread's current run.",
  },
  {
    name: "screenshot",
    method: "POST",
    path: "/muse/v1/screenshots",
    usage: "screenshot [--thread THREAD] [--url URL] [--label LABEL]",
    description:
      "Capture the research assistant's current thread page, or open a URL for the thread, and save the PNG under Desktop/Muse/截图/YYYY-MM-DD-v<version>. The response carries metadata and the base64 PNG; screenshots are listed with the screenshot-list command.",
  },
  {
    name: "screenshot-list",
    method: "GET",
    path: "/muse/v1/screenshots",
    usage: "screenshot-list",
    description:
      "List the versioned Muse screenshot folders on this machine. Only the latest completed development version is kept; Muse's retention window removes an older folder only after the user confirms the next-version instruction.",
  },
  {
    name: "screenshot-read",
    method: "GET",
    path: "/muse/v1/screenshots/VERSION?file=NAME",
    usage: "screenshot-read VERSION --file NAME",
    description:
      "Read one saved PNG from a versioned Muse screenshot folder, as base64 JSON. The path is constrained to the controlled screenshot root.",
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
  readonly messageSent: boolean;
  readonly run: { readonly status: string; readonly ordinal: number } | null;
  readonly messageCount: number;
  readonly runCount: number;
}

export interface MuseScreenshot {
  readonly version: string;
  readonly label: string | null;
  readonly fileName: string;
  readonly path: string;
  readonly sizeBytes: number;
  readonly createdAt: string;
  readonly source: "thread" | "url";
  readonly threadId: string | null;
  readonly pageUrl: string | null;
  readonly imageBase64: string;
}

export interface MuseScreenshotListing {
  readonly root: string;
  readonly folders: ReadonlyArray<{
    readonly name: string;
    readonly version: string;
    readonly createdAt: string | null;
    readonly screenshots: ReadonlyArray<{
      readonly fileName: string;
      readonly path: string;
      readonly sizeBytes: number;
      readonly createdAt: string;
    }>;
  }>;
}

export interface MuseGateway {
  readonly capabilities: () => Promise<MuseCapabilities>;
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
  readonly sendMessage: (threadId: string, text: string) => Promise<void>;
  readonly switchModel: (input: {
    readonly threadId: string;
    readonly providerInstanceId: string;
    readonly model: string;
    readonly modelOptions: ReadonlyArray<MuseModelOption>;
    readonly message?: string | undefined;
  }) => Promise<MuseSwitchModelResult>;
  readonly interrupt: (threadId: string) => Promise<void>;
  readonly takeScreenshot: (input: {
    readonly threadId: string | undefined;
    readonly url: string | undefined;
    readonly label: string | undefined;
  }) => Promise<MuseScreenshot>;
  readonly listScreenshots: () => Promise<MuseScreenshotListing>;
  readonly readScreenshot: (input: {
    readonly version: string;
    readonly fileName: string;
  }) => Promise<MuseScreenshot>;
}

export interface MuseControllerConfig {
  readonly enabled: boolean;
  readonly port: number;
  readonly publicKeyX: string;
}

export interface MuseControllerStatus {
  readonly enabled: boolean;
  readonly listening: boolean;
  readonly port: number;
  readonly address?: string;
  readonly publicKeyFingerprint: string;
  readonly lastCallAt?: string;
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
  if (Buffer.byteLength(input.request.body, "utf8") > MUSE_MAX_BODY_BYTES) {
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
      if (!projectId || !title || !providerInstanceId || !model || !message.trim()) {
        return {
          status: 400,
          body: errorBody(
            "invalidRequest",
            "projectId, title, providerInstanceId, model and message are required.",
          ),
        };
      }
      const created = await input.gateway.createThread({
        clientRequestId,
        projectId,
        title,
        providerInstanceId,
        model,
        runtimeMode: "full-access",
        interactionMode: body.interactionMode === "plan" ? "plan" : "default",
        message,
        attachments: [],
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
    if (route === "/screenshots") {
      if (input.request.method === "GET") {
        const listing = await input.gateway.listScreenshots();
        await audit({ action: "screenshot.list", result: "ok" });
        return { status: 200, body: listing };
      }
      if (input.request.method === "POST") {
        const body = JSON.parse(input.request.body) as Record<string, unknown>;
        const threadIdRaw = typeof body.threadId === "string" ? body.threadId.trim() : "";
        const url = typeof body.url === "string" ? body.url.trim() : "";
        const label = typeof body.label === "string" ? body.label.trim() : "";
        if (
          threadIdRaw.length > 0 &&
          (threadIdRaw.length > 256 || !/^[A-Za-z0-9:_-]+$/u.test(threadIdRaw))
        ) {
          return {
            status: 400,
            body: errorBody("invalidThreadId", "threadId format is invalid."),
          };
        }
        if (url.length > 0) {
          let parsed: URL;
          try {
            parsed = new URL(url);
          } catch {
            return {
              status: 400,
              body: errorBody("invalidRequest", "url must be an absolute http(s) URL."),
            };
          }
          if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
            return {
              status: 400,
              body: errorBody("invalidRequest", "url must be an absolute http(s) URL."),
            };
          }
          const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
          const octets = host.split(".").map(Number);
          const loopback =
            host === "localhost" ||
            host.endsWith(".localhost") ||
            host === "::1" ||
            host === "127.0.0.1";
          const tailscale =
            octets.length === 4 &&
            octets[0] === 100 &&
            octets[1] !== undefined &&
            octets[1] >= 64 &&
            octets[1] <= 127;
          if (!loopback && !tailscale) {
            return {
              status: 400,
              body: errorBody(
                "invalidRequest",
                "url must target this machine (localhost/127.0.0.1) or the Tailscale 100.64.0.0/10 network.",
              ),
            };
          }
        }
        if (label.length > 64 || !/^[A-Za-z0-9_-]*$/u.test(label)) {
          return {
            status: 400,
            body: errorBody(
              "invalidRequest",
              "label must be 0-64 letters, digits, hyphens, or underscores.",
            ),
          };
        }
        const shot = await input.gateway.takeScreenshot({
          threadId: threadIdRaw.length > 0 ? threadIdRaw : undefined,
          url: url.length > 0 ? url : undefined,
          label: label.length > 0 ? label : undefined,
        });
        await audit({
          action: "screenshot.take",
          threadId: shot.threadId === null ? undefined : shot.threadId,
          result: shot.fileName,
        });
        return { status: 202, body: shot };
      }
    }
    const screenshotRead = /^\/screenshots\/([^/]+)$/u.exec(route);
    if (screenshotRead && input.request.method === "GET") {
      let version: string;
      try {
        version = decodeURIComponent(screenshotRead[1]!);
      } catch {
        return {
          status: 400,
          body: errorBody("invalidRequest", "version contains invalid percent encoding."),
        };
      }
      const fileName = input.request.query.get("file") ?? "";
      if (!/^[A-Za-z0-9._-]{1,128}$/u.test(fileName) || !/\.png$/iu.test(fileName)) {
        return {
          status: 400,
          body: errorBody(
            "invalidRequest",
            "file is required and must be a PNG-safe file name (letters, digits, dot, hyphen, underscore).",
          ),
        };
      }
      const shot = await input.gateway.readScreenshot({
        version,
        fileName,
      });
      await audit({ action: "screenshot.read", result: fileName });
      return { status: 200, body: shot };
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
        if (!text) return { status: 400, body: errorBody("invalidRequest", "text is required.") };
        await input.gateway.sendMessage(threadId, text);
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
        const switched = await input.gateway.switchModel({
          threadId,
          providerInstanceId,
          model,
          modelOptions: modelOptions.value,
          ...(message === undefined ? {} : { message }),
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
