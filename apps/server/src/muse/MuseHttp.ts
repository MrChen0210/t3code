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
  readonly interrupt: (threadId: string) => Promise<void>;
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
  constructor(code: string, message: string, hint?: string, status = 409) {
    super(message);
    this.name = "MuseGatewayError";
    this.code = code;
    this.hint = hint;
    this.status = status;
  }
}

const errorBody = (code: string, message: string, hint?: string) => ({
  error: { code, message, ...(hint ? { hint } : {}) },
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
    const match = /^\/threads\/([^/]+?)(\/wait|\/messages|\/interrupt)?$/u.exec(route);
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
    }
    return { status: 404, body: errorBody("notFound", "Unknown Muse controller route.") };
  } catch (cause) {
    if (cause instanceof SyntaxError) {
      await audit({ action: "request", result: "failed", error: "invalidJson" });
      return { status: 400, body: errorBody("invalidJson", "Request body must be valid JSON.") };
    }
    if (cause instanceof MuseGatewayError) {
      await audit({ action: "request", result: "failed", error: cause.code });
      return { status: cause.status, body: errorBody(cause.code, cause.message, cause.hint) };
    }
    const message = cause instanceof Error ? cause.message : "The Muse controller request failed.";
    await audit({ action: "request", result: "failed", error: "requestFailed" });
    return { status: 500, body: errorBody("requestFailed", message) };
  }
}
