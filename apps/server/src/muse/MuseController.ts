// @effect-diagnostics nodeBuiltinImport:off - a controller-owned HTTP listener and its state files.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";

import {
  CommandId as CommandIdSchema,
  type MuseConfigureInput,
  type MuseControllerStatus,
  MessageId as MessageIdSchema,
  type ModelSelection,
  type ProviderOptionDescriptor,
  type ProviderOptionSelection,
  type OrchestrationProjectShell,
  type OrchestrationV2Command,
  type OrchestrationV2ThreadProjection,
  ProjectId as ProjectIdSchema,
  type ProjectId,
  ProviderInstanceId,
  type ServerProvider,
  ThreadId as ThreadIdSchema,
  type ThreadId,
  type CommandId,
} from "@t3tools/contracts";
import { DateTime } from "effect";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ServerConfig from "../config.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import type { ThreadLaunchInput } from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import { MUSE_DEFAULT_PUBLIC_KEY_X } from "./MuseAuth.ts";
import {
  defaultMuseStatus,
  handleMuseRequest,
  type MuseCapabilities,
  MUSE_DEFAULT_CONFIG,
  MUSE_DEFAULT_PORT,
  MUSE_MAX_BODY_BYTES,
  MUSE_MAX_CALLS_PER_MINUTE,
  type MuseControllerConfig,
  type MuseGateway,
  MuseGatewayError,
  museFingerprint,
  type MuseThreadProgress,
  pickTailscaleAddress,
} from "./MuseHttp.ts";

export interface MuseControllerService {
  readonly status: () => Effect.Effect<MuseControllerStatus>;
  readonly configure: (input: MuseConfigureInput) => Effect.Effect<MuseControllerStatus>;
  readonly reload: () => Effect.Effect<MuseControllerStatus>;
}

export class MuseController extends Context.Service<MuseController, MuseControllerService>()(
  "t3/muse/MuseController",
) {}

const CONFIG_VERSION = 1;
const AUDIT_KEYS = [
  "action",
  "path",
  "projectId",
  "providerInstanceId",
  "threadId",
  "model",
  "result",
  "error",
] as const;

export function clampMusePort(port: number | undefined): number {
  if (port === undefined || !Number.isFinite(port)) return MUSE_DEFAULT_PORT;
  const rounded = Math.trunc(port);
  return rounded >= 1 && rounded <= 65_535 ? rounded : MUSE_DEFAULT_PORT;
}

/** Tailscale hands out addresses from 100.64.0.0/10; nothing else may ever be bound. */
export function isTailscaleIpv4(address: string): boolean {
  const octets = address.split(".").map(Number);
  if (
    octets.length !== 4 ||
    octets.some((value) => !Number.isInteger(value) || value < 0 || value > 255)
  ) {
    return false;
  }
  return octets[0] === 100 && octets[1] !== undefined && octets[1] >= 64 && octets[1] <= 127;
}

/** Audit records carry only routing and outcome fields — never prompts, files or credentials. */
export function redactAuditLine(
  line: Record<string, unknown>,
  nowIso: string,
): Record<string, unknown> {
  const record: Record<string, unknown> = { ts: nowIso };
  for (const key of AUDIT_KEYS) {
    if (line[key] !== undefined) record[key] = line[key];
  }
  return record;
}

export function mapCapabilities(input: {
  readonly shells: ReadonlyArray<OrchestrationProjectShell>;
  readonly providers: ReadonlyArray<ServerProvider>;
}): MuseCapabilities {
  return {
    projects: input.shells.map((shell) => ({
      projectId: String(shell.id),
      title: shell.title,
      workspaceRoot: shell.workspaceRoot,
    })),
    providers: input.providers.map((provider) => ({
      providerInstanceId: String(provider.instanceId),
      driver: String(provider.driver),
      displayName: provider.displayName ?? String(provider.instanceId),
      models: (provider.models ?? []).map((model) => ({
        slug: model.slug,
        name: model.name,
        ...(model.capabilities?.optionDescriptors?.length
          ? { optionDescriptors: model.capabilities.optionDescriptors }
          : {}),
      })),
      // An honest availability flag: only providers that actually report limits say available.
      usageLimits: provider.usageLimits ? "available" : "unavailable",
    })),
  };
}

export function mapThreadProgress(
  threadId: string,
  projection: OrchestrationV2ThreadProjection,
): MuseThreadProgress {
  const latestRun = [...projection.runs].sort((left, right) => right.ordinal - left.ordinal)[0];
  const pending = projection.runtimeRequests.filter((request) => request.status === "pending");
  const waitingFor: MuseThreadProgress["waitingFor"] = pending.some(
    (request) => request.kind === "user_input",
  )
    ? "input"
    : pending.length > 0
      ? "approval"
      : null;
  const ordered = [...projection.messages].sort(
    (left, right) =>
      DateTime.toEpochMillis(left.createdAt) - DateTime.toEpochMillis(right.createdAt),
  );
  const latest = ordered[ordered.length - 1];
  const error = latestRun !== undefined && latestRun.status === "failed" ? "The run failed." : null;
  return {
    threadId,
    projectId: String(projection.thread.projectId),
    modelSelection: projection.thread.modelSelection,
    run: latestRun === undefined ? null : { status: latestRun.status, ordinal: latestRun.ordinal },
    waitingFor,
    error,
    latestMessage: latest === undefined ? null : latest.text.slice(0, 8_000),
  };
}

/**
 * Model selection is verified against the live catalog before a launch: an unknown provider or
 * model rejects with the selectable ones as a hint, and is never silently swapped.
 */
export function assertModelAvailable(
  providers: ReadonlyArray<ServerProvider>,
  providerInstanceId: string,
  model: string,
): { readonly ok: true } | { readonly ok: false; readonly error: MuseGatewayError } {
  const instance = providers.find(
    (candidate) => String(candidate.instanceId) === providerInstanceId,
  );
  if (instance === undefined) {
    return {
      ok: false,
      error: new MuseGatewayError(
        "providerUnavailable",
        `Provider instance '${providerInstanceId}' is not available.`,
        `Available provider instances: ${providers.map((candidate) => String(candidate.instanceId)).join(", ") || "none"}`,
      ),
    };
  }
  const models = instance.models ?? [];
  if (!models.some((candidate) => candidate.slug === model)) {
    return {
      ok: false,
      error: new MuseGatewayError(
        "modelUnavailable",
        `Model '${model}' is not available for provider '${providerInstanceId}'.`,
        `Available models: ${models.map((candidate) => candidate.slug).join(", ") || "none"}`,
      ),
    };
  }
  return { ok: true };
}

function validateModelOptions(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly providerInstanceId: string;
  readonly model: string;
  readonly options: ReadonlyArray<ProviderOptionSelection>;
}): { readonly ok: true } | { readonly ok: false; readonly error: MuseGatewayError } {
  if (input.options.length === 0) return { ok: true };
  const instance = input.providers.find(
    (candidate) => String(candidate.instanceId) === input.providerInstanceId,
  );
  const descriptorModel = instance?.models?.find((candidate) => candidate.slug === input.model);
  const descriptors: ReadonlyArray<ProviderOptionDescriptor> =
    descriptorModel?.capabilities?.optionDescriptors ?? [];
  const seen = new Set<string>();
  for (const selection of input.options) {
    if (seen.has(selection.id)) {
      return {
        ok: false,
        error: new MuseGatewayError(
          "invalidModelOptions",
          `Option '${selection.id}' was specified more than once.`,
          undefined,
          400,
        ),
      };
    }
    seen.add(selection.id);
    const descriptor = descriptors.find((candidate) => candidate.id === selection.id);
    if (descriptor === undefined) {
      return {
        ok: false,
        error: new MuseGatewayError(
          "invalidModelOptions",
          `Unknown option '${selection.id}' for model '${input.model}'.`,
          `Supported options: ${descriptors.map((candidate) => candidate.id).join(", ") || "none"}.`,
          400,
        ),
      };
    }
    if (descriptor.type === "boolean" && typeof selection.value !== "boolean") {
      return {
        ok: false,
        error: new MuseGatewayError(
          "invalidModelOptions",
          `Option '${selection.id}' expects a boolean value.`,
          undefined,
          400,
        ),
      };
    }
    if (
      descriptor.type === "select" &&
      (typeof selection.value !== "string" ||
        !descriptor.options.some((choice) => choice.id === selection.value))
    ) {
      return {
        ok: false,
        error: new MuseGatewayError(
          "invalidModelOptions",
          `Option '${selection.id}' has an invalid value for model '${input.model}'.`,
          `Allowed values: ${descriptor.options.map((choice) => choice.id).join(", ")}.`,
          400,
        ),
      };
    }
  }
  return { ok: true };
}

const REASONING_EFFORT_OPTION_ID = "reasoningEffort";
// Fixed ordering for the standard level names; unknown names keep the provider's own order.
const REASONING_LEVEL_RANK: Readonly<Record<string, number>> = {
  none: 0,
  minimal: 1,
  low: 2,
  medium: 3,
  high: 4,
  xhigh: 5,
  max: 6,
  ultra: 7,
};

function isReasoningDescriptor(descriptor: ProviderOptionDescriptor): boolean {
  return (
    descriptor.type === "select" &&
    (descriptor.role === "reasoning" || descriptor.id === REASONING_EFFORT_OPTION_ID)
  );
}

/** Highest level the model actually offers; Max wins whenever it is present. */
function highestReasoningOptionId(descriptor: ProviderOptionDescriptor): string | undefined {
  if (descriptor.type !== "select" || descriptor.options.length === 0) return undefined;
  const ids = descriptor.options.map((option) => option.id);
  const max = ids.find((id) => id.trim().toLowerCase() === "max");
  if (max !== undefined) return max;
  let best = ids[ids.length - 1]!;
  let bestRank = -1;
  for (const id of ids) {
    const rank = REASONING_LEVEL_RANK[id.trim().toLowerCase()];
    if (rank !== undefined && rank > bestRank) {
      best = id;
      bestRank = rank;
    }
  }
  return best;
}

/**
 * A Muse-created thread carries an explicit reasoning level chosen from that model's own
 * descriptors — never a level borrowed from another channel and never one the model lacks.
 */
function withDefaultReasoningOption(input: {
  readonly providers: ReadonlyArray<ServerProvider>;
  readonly providerInstanceId: string;
  readonly model: string;
  readonly options: ReadonlyArray<ProviderOptionSelection>;
}): ReadonlyArray<ProviderOptionSelection> {
  const instance = input.providers.find(
    (candidate) => String(candidate.instanceId) === input.providerInstanceId,
  );
  const descriptorModel = instance?.models?.find((candidate) => candidate.slug === input.model);
  const descriptor = descriptorModel?.capabilities?.optionDescriptors?.find(isReasoningDescriptor);
  if (descriptor === undefined || input.options.some((option) => option.id === descriptor.id))
    return input.options;
  const highest = highestReasoningOptionId(descriptor);
  return highest === undefined
    ? input.options
    : [...input.options, { id: descriptor.id, value: highest }];
}

const errorText = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

export interface MuseGatewayServices {
  readonly runEffect: <A, E>(effect: Effect.Effect<A, E, never>) => Promise<A>;
  readonly listProjects: () => Effect.Effect<
    ReadonlyArray<OrchestrationProjectShell>,
    MuseGatewayError
  >;
  readonly listProviders: Effect.Effect<ReadonlyArray<ServerProvider>>;
  readonly launch: (
    input: ThreadLaunchInput,
  ) => Effect.Effect<{ readonly threadId: ThreadId }, MuseGatewayError>;
  readonly getThreadProjection: (
    threadId: ThreadId,
  ) => Effect.Effect<OrchestrationV2ThreadProjection, MuseGatewayError>;
  readonly dispatch: (command: OrchestrationV2Command) => Effect.Effect<void, MuseGatewayError>;
  readonly interrupt: (input: {
    readonly projectId: ProjectId;
    readonly commandId: CommandId;
    readonly threadId: ThreadId;
  }) => Effect.Effect<void, MuseGatewayError>;
}

/** Wraps the real orchestration services in the plain-Promise gateway the HTTP layer consumes. */
export function makeMuseGateway(deps: MuseGatewayServices): MuseGateway {
  return {
    capabilities: async () => {
      const [shells, providers] = await Promise.all([
        deps.runEffect(deps.listProjects()),
        deps.runEffect(deps.listProviders),
      ]);
      return mapCapabilities({ shells, providers });
    },
    createThread: async (input) => {
      const providers = await deps.runEffect(deps.listProviders);
      const check = assertModelAvailable(providers, input.providerInstanceId, input.model);
      if (!check.ok) throw check.error;
      const requestedOptions = withDefaultReasoningOption({
        providers,
        providerInstanceId: input.providerInstanceId,
        model: input.model,
        options: input.modelOptions ?? [],
      });
      const optionsCheck = validateModelOptions({
        providers,
        providerInstanceId: input.providerInstanceId,
        model: input.model,
        options: requestedOptions,
      });
      if (!optionsCheck.ok) throw optionsCheck.error;
      const modelSelection: ModelSelection = {
        instanceId: ProviderInstanceId.make(input.providerInstanceId),
        model: input.model,
        ...(requestedOptions.length > 0 ? { options: requestedOptions } : {}),
      };
      try {
        const result = await deps.runEffect(
          deps.launch({
            commandId: CommandIdSchema.make(`command:muse:${input.clientRequestId}`),
            projectId: ProjectIdSchema.make(input.projectId),
            title: input.title,
            modelSelection,
            runtimeMode: input.runtimeMode,
            interactionMode: input.interactionMode,
            workspaceStrategy: { type: "root" },
            initialMessage: {
              messageId: MessageIdSchema.make(`message:muse:${input.clientRequestId}`),
              text: input.message,
              attachments: input.attachments,
            },
            createdBy: "user",
            creationSource: "mcp",
          }),
        );
        return { threadId: String(result.threadId) };
      } catch (cause) {
        if (cause instanceof MuseGatewayError) throw cause;
        throw new MuseGatewayError("launchFailed", errorText(cause), undefined, 502);
      }
    },
    readThread: async (threadId) => {
      const projection = await deps.runEffect(
        deps.getThreadProjection(ThreadIdSchema.make(threadId)),
      );
      return mapThreadProgress(threadId, projection);
    },
    sendMessage: async (threadId, text) => {
      const command: OrchestrationV2Command = {
        type: "message.dispatch",
        commandId: CommandIdSchema.make(`command:muse:send:${NodeCrypto.randomUUID()}`),
        threadId: ThreadIdSchema.make(threadId),
        messageId: MessageIdSchema.make(`message:muse:send:${NodeCrypto.randomUUID()}`),
        text,
        attachments: [],
        createdBy: "user",
        creationSource: "mcp",
        dispatchMode: { type: "start_immediately" },
      };
      try {
        await deps.runEffect(deps.dispatch(command));
      } catch (cause) {
        if (cause instanceof MuseGatewayError) throw cause;
        throw new MuseGatewayError("sendFailed", errorText(cause), undefined, 502);
      }
    },
    interrupt: async (threadId) => {
      const projection = await deps.runEffect(
        deps.getThreadProjection(ThreadIdSchema.make(threadId)),
      );
      try {
        await deps.runEffect(
          deps.interrupt({
            projectId: projection.thread.projectId,
            commandId: CommandIdSchema.make(`command:muse:interrupt:${NodeCrypto.randomUUID()}`),
            threadId: ThreadIdSchema.make(threadId),
          }),
        );
      } catch (cause) {
        if (cause instanceof MuseGatewayError) throw cause;
        throw new MuseGatewayError("interruptFailed", errorText(cause), undefined, 502);
      }
    },
  };
}

export interface MuseControllerCoreDeps {
  readonly stateDir: string;
  readonly gateway: MuseGateway;
  readonly pickAddress?: () => string | undefined;
  readonly now?: () => number;
  /** Test seams: replace the real Tailscale listener bind/unbind. */
  readonly bind?: (address: string, port: number) => Promise<void>;
  readonly unbind?: () => Promise<void>;
}

export interface MuseControllerRuntime extends MuseControllerService {
  readonly shutdown: () => Promise<void>;
}

interface PersistedConfig {
  readonly version: number;
  readonly port: number;
  readonly publicKeyX: string;
}

/**
 * The controller core holds all mutable state (enabled flag, listener, dedupe maps) and is
 * independent of Effect services, so it can be unit-tested with injected bind/gateway seams.
 */
export function makeMuseControllerCore(deps: MuseControllerCoreDeps): MuseControllerRuntime {
  const now = deps.now ?? Date.now;
  const museDir = NodePath.join(deps.stateDir, "muse");
  const configPath = NodePath.join(museDir, "muse-controller.json");
  const auditPath = NodePath.join(museDir, "muse-audit.ndjson");

  const persisted = readPersisted();
  const state = {
    enabled: false,
    listening: false,
    port: persisted.port,
    publicKeyX: persisted.publicKeyX,
    address: undefined as string | undefined,
    lastCallAt: undefined as string | undefined,
    error: undefined as string | undefined,
  };
  const seenNonces = new Map<string, number>();
  const idempotency = new Map<string, string>();
  const callTimestamps: number[] = [];

  let server: NodeHttp.Server | null = null;
  let pendingStart: Promise<void> | null = null;

  function readPersisted(): PersistedConfig {
    try {
      const raw = NodeFS.readFileSync(configPath, "utf8");
      const parsed = JSON.parse(raw) as Partial<PersistedConfig>;
      return {
        version: CONFIG_VERSION,
        port: clampMusePort(parsed.port),
        publicKeyX:
          typeof parsed.publicKeyX === "string" && parsed.publicKeyX.trim().length > 0
            ? parsed.publicKeyX.trim()
            : MUSE_DEFAULT_PUBLIC_KEY_X,
      };
    } catch {
      return {
        version: CONFIG_VERSION,
        port: MUSE_DEFAULT_CONFIG.port,
        publicKeyX: MUSE_DEFAULT_PUBLIC_KEY_X,
      };
    }
  }

  async function persist(): Promise<void> {
    const record: PersistedConfig = {
      version: CONFIG_VERSION,
      port: state.port,
      publicKeyX: state.publicKeyX,
    };
    await NodeFSP.mkdir(museDir, { recursive: true });
    await NodeFSP.writeFile(configPath, `${JSON.stringify(record, null, 2)}\n`, "utf8");
  }

  const appendAudit = async (line: Record<string, unknown>): Promise<void> => {
    try {
      // @effect-diagnostics-next-line globalDate:off - renders the injected clock, not the wall clock.
      const record = redactAuditLine(line, new Date(now()).toISOString());
      await NodeFSP.mkdir(museDir, { recursive: true });
      await NodeFSP.appendFile(auditPath, `${JSON.stringify(record)}\n`, "utf8");
    } catch {
      // Auditing must never fail a request.
    }
  };

  const handleIncoming = (request: NodeHttp.IncomingMessage, response: NodeHttp.ServerResponse) => {
    void (async () => {
      try {
        const url = new URL(request.url ?? "/", "http://muse.local");
        const headers: Record<string, string | undefined> = {};
        for (const [key, value] of Object.entries(request.headers)) {
          headers[key] = Array.isArray(value) ? value[0] : value;
        }
        const nowMs = now();
        while (callTimestamps.length > 0 && nowMs - callTimestamps[0]! >= 60_000) {
          callTimestamps.shift();
        }
        if (callTimestamps.length >= MUSE_MAX_CALLS_PER_MINUTE) {
          // @effect-diagnostics-next-line globalDate:off - renders the injected clock for lastCallAt.
          state.lastCallAt = new Date(nowMs).toISOString();
          respondJson(response, 429, {
            error: {
              code: "rateLimited",
              message: "Too many Muse controller requests; retry after a minute.",
            },
          });
          return;
        }
        callTimestamps.push(nowMs);
        const chunks: Buffer[] = [];
        let size = 0;
        let tooLarge = false;
        await new Promise<void>((resolve) => {
          request.on("data", (chunk: Buffer) => {
            size += chunk.length;
            if (size > MUSE_MAX_BODY_BYTES) {
              tooLarge = true;
              return;
            }
            chunks.push(chunk);
          });
          request.on("end", () => resolve());
          request.on("error", () => resolve());
        });
        // @effect-diagnostics-next-line globalDate:off - renders the injected clock for lastCallAt.
        state.lastCallAt = new Date(nowMs).toISOString();
        if (tooLarge) {
          respondJson(response, 413, {
            error: { code: "bodyTooLarge", message: "Request body is too large." },
          });
          return;
        }
        const config: MuseControllerConfig = {
          enabled: state.enabled,
          port: state.port,
          publicKeyX: state.publicKeyX,
        };
        const result = await handleMuseRequest({
          request: {
            method: request.method ?? "GET",
            path: url.pathname,
            query: url.searchParams,
            headers,
            body: Buffer.concat(chunks).toString("utf8"),
          },
          config,
          gateway: deps.gateway,
          seenNonces,
          idempotency,
          nowMs,
          audit: appendAudit,
        });
        respondJson(response, result.status, result.body);
      } catch {
        respondJson(response, 500, {
          error: { code: "requestFailed", message: "The Muse controller request failed." },
        });
      }
    })();
  };

  const defaultBind = async (address: string, port: number): Promise<void> => {
    if (server === null) server = NodeHttp.createServer(handleIncoming);
    const activeServer = server;
    await new Promise<void>((resolve, reject) => {
      const onError = (cause: Error) => {
        activeServer.off("listening", onListening);
        reject(cause);
      };
      const onListening = () => {
        activeServer.off("error", onError);
        resolve();
      };
      activeServer.once("error", onError);
      activeServer.once("listening", onListening);
      activeServer.listen(port, address);
    });
  };
  const defaultUnbind = async (): Promise<void> => {
    if (server === null || !server.listening) return;
    await new Promise<void>((resolve) => server?.close(() => resolve()));
  };

  const bind = deps.bind ?? defaultBind;
  const unbind = deps.unbind ?? defaultUnbind;

  const start = async (): Promise<void> => {
    if (state.listening) return;
    if (pendingStart !== null) {
      await pendingStart;
      return;
    }
    const address = (deps.pickAddress ?? pickTailscaleAddress)();
    if (address === undefined || !isTailscaleIpv4(address)) {
      state.listening = false;
      state.address = undefined;
      state.error =
        "No Tailscale (100.64.0.0/10) IPv4 address is available; refusing to bind a non-Tailscale address.";
      return;
    }
    pendingStart = (async () => {
      try {
        await bind(address, state.port);
        state.address = address;
        state.listening = true;
        state.error = undefined;
      } catch (cause) {
        state.listening = false;
        state.address = undefined;
        state.error = errorText(cause);
      }
    })();
    try {
      await pendingStart;
    } finally {
      pendingStart = null;
    }
  };

  const stop = async (): Promise<void> => {
    if (!state.listening) {
      state.address = undefined;
      return;
    }
    try {
      await unbind();
    } catch {
      // A failed close still leaves us not listening.
    }
    state.listening = false;
    state.address = undefined;
  };

  const buildStatus = (): MuseControllerStatus => {
    const status: {
      -readonly [K in keyof MuseControllerStatus]: MuseControllerStatus[K];
    } = {
      enabled: state.enabled,
      listening: state.listening,
      port: state.port,
      publicKeyFingerprint: museFingerprint(state.publicKeyX),
    };
    if (state.address !== undefined) status.address = state.address;
    if (state.lastCallAt !== undefined) status.lastCallAt = state.lastCallAt;
    if (state.error !== undefined) status.error = state.error;
    return status;
  };

  const applyConfigure = async (input: MuseConfigureInput): Promise<MuseControllerStatus> => {
    try {
      if (input.port !== undefined) state.port = clampMusePort(input.port);
      if (input.publicKeyX !== undefined && input.publicKeyX.trim().length > 0) {
        state.publicKeyX = input.publicKeyX.trim();
      }
      state.enabled = input.enabled;
      await persist();
      if (state.enabled) {
        await stop();
        await start();
      } else {
        await stop();
        state.error = undefined;
      }
    } catch (cause) {
      state.error = errorText(cause);
    }
    return buildStatus();
  };

  const applyReload = async (): Promise<MuseControllerStatus> => {
    try {
      const latest = readPersisted();
      state.port = latest.port;
      state.publicKeyX = latest.publicKeyX;
      if (state.enabled) {
        await stop();
        await start();
      } else {
        await stop();
      }
    } catch (cause) {
      state.error = errorText(cause);
    }
    return buildStatus();
  };

  return {
    status: () => Effect.sync(buildStatus),
    configure: (input) => Effect.promise(() => applyConfigure(input)),
    reload: () => Effect.promise(applyReload),
    shutdown: () => stop(),
  };
}

function respondJson(response: NodeHttp.ServerResponse, status: number, body: unknown): void {
  if (response.headersSent) return;
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

export const layer = Layer.effect(
  MuseController,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    const projects = yield* ProjectService.ProjectService;
    const registry = yield* ProviderRegistry.ProviderRegistry;
    const launches = yield* ThreadLaunchService.ThreadLaunchService;
    const threads = yield* ThreadManagementService.ThreadManagementService;
    // Capture the full service context once so the Promise-based gateway can re-enter it.
    const runEffect = Effect.runPromiseWith(yield* Effect.context<never>());
    const gateway = makeMuseGateway({
      runEffect,
      listProjects: () =>
        projects
          .listShells()
          .pipe(
            Effect.mapError(
              (cause) => new MuseGatewayError("capabilitiesFailed", errorText(cause)),
            ),
          ),
      listProviders: registry.getProviders,
      launch: (input) =>
        launches
          .launch(input)
          .pipe(
            Effect.mapError(
              (cause) => new MuseGatewayError("launchFailed", errorText(cause), undefined, 502),
            ),
          ),
      getThreadProjection: (threadId) =>
        threads
          .getThreadProjection(threadId)
          .pipe(
            Effect.mapError(
              (cause) => new MuseGatewayError("readFailed", errorText(cause), undefined, 502),
            ),
          ),
      dispatch: (command) =>
        threads.dispatch(command).pipe(
          Effect.mapError(
            (cause) => new MuseGatewayError("sendFailed", errorText(cause), undefined, 502),
          ),
          Effect.asVoid,
        ),
      interrupt: (input) =>
        threads.interruptThread(input).pipe(
          Effect.mapError(
            (cause) => new MuseGatewayError("interruptFailed", errorText(cause), undefined, 502),
          ),
          Effect.asVoid,
        ),
    });
    const runtime = makeMuseControllerCore({ stateDir: config.stateDir, gateway });
    yield* Effect.addFinalizer(() => Effect.promise(() => runtime.shutdown()).pipe(Effect.ignore));
    return MuseController.of(runtime);
  }),
);

/** A status shaped like "disabled" for callers that read Muse before the layer is built. */
export const unavailableService: MuseControllerService = {
  status: () => Effect.succeed(defaultMuseStatus()),
  configure: () => Effect.succeed(defaultMuseStatus()),
  reload: () => Effect.succeed(defaultMuseStatus()),
};
