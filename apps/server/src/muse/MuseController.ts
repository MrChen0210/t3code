// @effect-diagnostics nodeBuiltinImport:off - a controller-owned HTTP listener and its state files.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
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

import * as NodeUtil from "node:util";
import packageJson from "../../package.json" with { type: "json" };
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
  MUSE_COMMANDS,
  MUSE_DEFAULT_CONFIG,
  MUSE_DEFAULT_PORT,
  MUSE_MAX_BODY_BYTES,
  MUSE_MAX_CALLS_PER_MINUTE,
  MUSE_PATH_PREFIX,
  type MuseControllerConfig,
  type MuseGateway,
  MuseGatewayError,
  museFingerprint,
  type MuseScreenshot,
  type MuseScreenshotListing,
  type MuseSwitchModelResult,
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
  "method",
  "status",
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
    commands: MUSE_COMMANDS,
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
    title: projection.thread.title,
    archivedAt:
      projection.thread.archivedAt === null
        ? null
        : DateTime.formatIso(projection.thread.archivedAt),
    deletedAt:
      projection.thread.deletedAt === null ? null : DateTime.formatIso(projection.thread.deletedAt),
    visible: projection.thread.deletedAt === null && projection.thread.archivedAt === null,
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

const BUSY_RUN_STATUSES: ReadonlySet<string> = new Set([
  "queued",
  "preparing",
  "starting",
  "running",
  "waiting",
]);

function latestBusyRun(
  projection: OrchestrationV2ThreadProjection,
): { readonly status: string; readonly ordinal: number } | undefined {
  const runs = projection.runs
    .filter((run) => BUSY_RUN_STATUSES.has(run.status))
    .toSorted((left, right) => right.ordinal - left.ordinal);
  const run = runs[0];
  return run === undefined ? undefined : { status: run.status, ordinal: run.ordinal };
}

function busyThreadError(
  threadId: string,
  run: { readonly status: string; readonly ordinal: number },
  projection: OrchestrationV2ThreadProjection,
): MuseGatewayError {
  return new MuseGatewayError(
    "threadBusy",
    `Thread '${threadId}' has a queued or active run (status: ${run.status}, ordinal: ${run.ordinal}); switch models after it settles or interrupt it first.`,
    "Wait for the run to finish, or POST /threads/THREAD/interrupt and confirm the run is terminal, then retry.",
    409,
    {
      threadId,
      projectId: String(projection.thread.projectId),
      title: projection.thread.title,
      run,
    },
  );
}

/** Restores a deleted thread, rejects an archived one, and returns the visible projection. */
async function ensureMuseThreadVisible(
  deps: MuseGatewayServices,
  threadId: ThreadId,
  projection: OrchestrationV2ThreadProjection,
): Promise<OrchestrationV2ThreadProjection> {
  if (projection.thread.archivedAt !== null) {
    throw new MuseGatewayError(
      "threadArchived",
      `Thread '${String(threadId)}' is archived and cannot receive controller work.`,
      "Restore it from Settings → Archived threads, then retry.",
      409,
    );
  }
  if (projection.thread.deletedAt === null) return projection;
  const title =
    projection.thread.title === "Deleted thread" || projection.thread.title.trim() === ""
      ? "Muse 派发（已恢复）"
      : projection.thread.title;
  try {
    await deps.runEffect(
      deps.dispatch({
        type: "thread.restore",
        commandId: CommandIdSchema.make(`command:muse:restore:${NodeCrypto.randomUUID()}`),
        threadId,
        ...(title ? { title } : {}),
      }),
    );
  } catch (cause) {
    // A concurrent restore may have won; only report failure if it is still deleted.
    const recheck = await deps.runEffect(deps.getThreadProjection(threadId));
    if (recheck.thread.deletedAt !== null) {
      throw new MuseGatewayError(
        "threadRestoreFailed",
        `Thread '${String(threadId)}' is deleted and could not be restored: ${errorText(cause)}`,
        "Restore the deleted thread from the app, then retry.",
        502,
      );
    }
    return recheck;
  }
  // Dispatch success means the restore was accepted; the row may not be projected yet, so
  // report it as visible and let the following command read the settled projection itself.
  return { ...projection, thread: { ...projection.thread, deletedAt: null } };
}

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
  /** Captures a thread page (optionally after navigating to a URL) and saves the PNG. */
  readonly screenshot?: (input: {
    readonly threadId: string | undefined;
    readonly url: string | undefined;
    readonly label: string | undefined;
  }) => Effect.Effect<MuseScreenshot, MuseGatewayError>;
  readonly listScreenshots?: () => Effect.Effect<MuseScreenshotListing, MuseGatewayError>;
  readonly readScreenshot?: (
    version: string,
    fileName: string,
  ) => Effect.Effect<MuseScreenshot, MuseGatewayError>;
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
      const typedThreadId = ThreadIdSchema.make(threadId);
      const beforeSend = await deps.runEffect(deps.getThreadProjection(typedThreadId));
      await ensureMuseThreadVisible(deps, typedThreadId, beforeSend);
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
        // Message events refresh the transcript; this metadata touch refreshes the thread row's
        // activity timestamp so the project sidebar reorders and repaints after a control send.
        await deps.runEffect(
          deps
            .dispatch({
              type: "thread.metadata.update",
              commandId: CommandIdSchema.make(`command:muse:activity:${NodeCrypto.randomUUID()}`),
              threadId: typedThreadId,
            })
            .pipe(Effect.ignore),
        );
      } catch (cause) {
        if (cause instanceof MuseGatewayError) throw cause;
        throw new MuseGatewayError("sendFailed", errorText(cause), undefined, 502);
      }
    },
    switchModel: async (input) => {
      const providers = await deps.runEffect(deps.listProviders);
      const available = assertModelAvailable(providers, input.providerInstanceId, input.model);
      if (!available.ok) throw available.error;
      const optionsCheck = validateModelOptions({
        providers,
        providerInstanceId: input.providerInstanceId,
        model: input.model,
        options: input.modelOptions,
      });
      if (!optionsCheck.ok) throw optionsCheck.error;
      const modelSelection: ModelSelection = {
        instanceId: ProviderInstanceId.make(input.providerInstanceId),
        model: input.model,
        ...(input.modelOptions.length > 0 ? { options: input.modelOptions } : {}),
      };
      const typedThreadId = ThreadIdSchema.make(input.threadId);
      const before = await deps.runEffect(deps.getThreadProjection(typedThreadId));
      const visibleProjection = await ensureMuseThreadVisible(deps, typedThreadId, before);
      const busy = latestBusyRun(visibleProjection);
      if (busy !== undefined) throw busyThreadError(input.threadId, busy, visibleProjection);
      const previousModelSelection = visibleProjection.thread.modelSelection;
      const message = input.message;
      try {
        if (message === undefined) {
          await deps.runEffect(
            deps.dispatch({
              type: "thread.model-selection.set",
              commandId: CommandIdSchema.make(`command:muse:switch:${NodeCrypto.randomUUID()}`),
              threadId: typedThreadId,
              modelSelection,
            }),
          );
        } else {
          await deps.runEffect(
            deps.dispatch({
              type: "message.dispatch",
              commandId: CommandIdSchema.make(`command:muse:switch:${NodeCrypto.randomUUID()}`),
              threadId: typedThreadId,
              messageId: MessageIdSchema.make(`message:muse:switch:${NodeCrypto.randomUUID()}`),
              text: message,
              attachments: [],
              createdBy: "user",
              creationSource: "mcp",
              modelSelection,
              dispatchMode: { type: "start_immediately" },
            }),
          );
          // Keep the thread row's activity fresh, exactly like a control send.
          await deps.runEffect(
            deps
              .dispatch({
                type: "thread.metadata.update",
                commandId: CommandIdSchema.make(
                  `command:muse:switch-activity:${NodeCrypto.randomUUID()}`,
                ),
                threadId: typedThreadId,
              })
              .pipe(Effect.ignore),
          );
        }
      } catch (cause) {
        // A run may have started between the idle check and the dispatch. Report that race as busy
        // instead of letting the caller guess whether a partial switch landed.
        let after: OrchestrationV2ThreadProjection | null = null;
        try {
          after = await deps.runEffect(deps.getThreadProjection(typedThreadId));
        } catch {
          after = null;
        }
        const raced = after === null ? undefined : latestBusyRun(after);
        if (raced !== undefined && after !== null) {
          throw busyThreadError(input.threadId, raced, after);
        }
        if (cause instanceof MuseGatewayError) {
          if (message === undefined && cause.code === "sendFailed") {
            throw new MuseGatewayError("switchModelFailed", cause.message, cause.hint, 502);
          }
          throw cause;
        }
        throw new MuseGatewayError(
          message === undefined ? "switchModelFailed" : "sendFailed",
          errorText(cause),
          undefined,
          502,
        );
      }
      const after = await deps.runEffect(deps.getThreadProjection(typedThreadId));
      const progress = mapThreadProgress(input.threadId, after);
      const result: MuseSwitchModelResult = {
        threadId: input.threadId,
        projectId: progress.projectId,
        title: progress.title,
        visible: progress.visible,
        previousModelSelection,
        // The dispatched command carries this selection into the new run. The thread projection
        // catches up when the run starts, so return the requested value instead of a stale read.
        modelSelection,
        messageSent: message !== undefined,
        run: progress.run,
        messageCount: after.messages.length,
        runCount: after.runs.length,
      };
      return result;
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
    takeScreenshot: async (input) => {
      if (deps.screenshot === undefined) {
        throw new MuseGatewayError(
          "screenshotUnsupported",
          "Screenshot capture is not configured for this controller.",
          undefined,
          501,
        );
      }
      return await deps.runEffect(
        deps.screenshot({
          threadId: input.threadId,
          url: input.url,
          label: input.label,
        }),
      );
    },
    listScreenshots: async () => {
      if (deps.listScreenshots === undefined) {
        throw new MuseGatewayError(
          "screenshotUnsupported",
          "Screenshot listing is not configured.",
          undefined,
          501,
        );
      }
      return await deps.runEffect(deps.listScreenshots());
    },
    readScreenshot: async (input) => {
      if (deps.readScreenshot === undefined) {
        throw new MuseGatewayError(
          "screenshotUnsupported",
          "Screenshot reading is not configured.",
          undefined,
          501,
        );
      }
      return await deps.runEffect(deps.readScreenshot(input.version, input.fileName));
    },
  };
}

const MUSE_SCREENSHOT_ROOT_NAME = "截图";
const MUSE_SCREENSHOT_FOLDER_DATE = /^(\d{4}-\d{2}-\d{2})-v(\d+)$/u;
const MUSE_SCREENSHOT_FILE = /^[A-Za-z0-9._-]{1,128}\.png$/u;
const MUSE_SCREENSHOT_MAX_BYTES = 32 * 1024 * 1024;

/**
 * The controlled screenshot root is fixed to the user's desktop: Desktop/Muse/截图.
 * The controller never exposes or accepts any other path for screenshot reads or writes.
 */
export function museScreenshotRoot(home = NodeOS.homedir()): string {
  return NodePath.join(home, "Desktop", "Muse", MUSE_SCREENSHOT_ROOT_NAME);
}

/**
 * One folder per released development version: YYYY-MM-DD-vNN. A version is released by the
 * GitHub commit that increments it, so the folder name is deterministic from package.json.
 */
export function museScreenshotFolderName(
  version: string,
  // @effect-diagnostics-next-line globalDate:off - a plain path helper, not Effect runtime state.
  isoDate = new Date().toISOString().slice(0, 10),
): string {
  const clean = version.trim();
  const match = /\.(\d+)$/u.exec(clean);
  const build = match?.[1] ?? "0";
  return `${isoDate}-v${build}`;
}

/**
 * Resolves a screenshot filename without accepting separators, traversal, alternate streams,
 * or any parent outside the controlled screenshot root.
 */
export function resolveMuseScreenshotPath(input: {
  readonly root: string;
  readonly folder: string;
  readonly fileName: string;
}): string | null {
  if (
    !MUSE_SCREENSHOT_FOLDER_DATE.test(input.folder) ||
    !MUSE_SCREENSHOT_FILE.test(input.fileName)
  ) {
    return null;
  }
  if (NodePath.sep === "\\" && /[:\u0000]/u.test(input.fileName)) return null;
  const candidate = NodePath.resolve(input.root, input.folder, input.fileName);
  const root = NodePath.resolve(input.root);
  if (NodePath.dirname(NodePath.dirname(candidate)) !== root) return null;
  return candidate;
}

/** Guards the retention seam: only whole version folders directly inside the root. */
export function resolveMuseScreenshotFolder(input: {
  readonly root: string;
  readonly folder: string;
}): string | null {
  if (!MUSE_SCREENSHOT_FOLDER_DATE.test(input.folder)) return null;
  const candidate = NodePath.resolve(input.root, input.folder);
  const root = NodePath.resolve(input.root);
  if (NodePath.dirname(candidate) !== root) return null;
  return candidate;
}

interface MuseScreenshotStore {
  readonly root: string;
  readonly version: string;
  readonly folder: string;
  readonly save: (fileName: string, data: Uint8Array) => Promise<string>;
  readonly list: () => Promise<MuseScreenshotListing>;
  readonly read: (folder: string, fileName: string) => Promise<MuseScreenshot>;
}

/**
 * Filesystem-backed screenshot storage. The folder is derived from the running version, so one
 * GitHub release never mixes with another, and reads/listings never leave the controlled root.
 */
export function makeMuseScreenshotStore(input: {
  readonly root: string;
  readonly version: string;
}): MuseScreenshotStore {
  const folder = museScreenshotFolderName(input.version);
  const folderPath = resolveMuseScreenshotFolder({ root: input.root, folder });
  if (folderPath === null) throw new Error("Invalid Muse screenshot folder.");
  const buildVersion = /\.([0-9]+)$/u.exec(input.version.trim())?.[1] ?? input.version.trim();
  const labelFromName = (fileName: string) => {
    const match = /^(?:\d{8}T\d{6}Z)-([A-Za-z0-9_-]{1,64})\.png$/u.exec(fileName);
    return match?.[1] ?? null;
  };
  const metadata = (record: {
    readonly path: string;
    readonly sizeBytes: number;
    readonly createdAt: string;
    readonly folder: string;
    readonly fileName: string;
    readonly label: string | null;
    readonly source: "thread" | "url";
    readonly threadId: string | null;
    readonly pageUrl: string | null;
    readonly imageBase64: string;
  }): MuseScreenshot => ({
    version: record.folder.replace(/^\d{4}-\d{2}-\d{2}-v/u, ""),
    label: record.label,
    fileName: record.fileName,
    path: record.path,
    sizeBytes: record.sizeBytes,
    createdAt: record.createdAt,
    source: record.source,
    threadId: record.threadId,
    pageUrl: record.pageUrl,
    imageBase64: record.imageBase64,
  });
  const statRecord = (fileName: string, path: string) => {
    const stat = NodeFS.statSync(path);
    return {
      fileName,
      path,
      sizeBytes: stat.size,
      // @effect-diagnostics-next-line globalDate:off - renders file metadata, not runtime state.
      createdAt: new Date(stat.mtimeMs).toISOString(),
    };
  };
  return {
    root: input.root,
    version: buildVersion,
    folder,
    save: async (fileName, data) => {
      if (!MUSE_SCREENSHOT_FILE.test(fileName)) {
        throw new MuseGatewayError("invalidScreenshotName", "The screenshot file name is invalid.");
      }
      if (data.byteLength === 0 || data.byteLength > MUSE_SCREENSHOT_MAX_BYTES) {
        throw new MuseGatewayError(
          "screenshotTooLarge",
          "The screenshot is empty or exceeds the 32 MiB transfer limit.",
        );
      }
      await NodeFSP.mkdir(folderPath, { recursive: true });
      const path = NodePath.join(folderPath, fileName);
      await NodeFSP.writeFile(path, data);
      return path;
    },
    list: async () => {
      const folders: Array<MuseScreenshotListing["folders"][number]> = [];
      let entries: Array<NodeFS.Dirent> = [];
      try {
        entries = await NodeFSP.readdir(input.root, { withFileTypes: true });
      } catch (cause) {
        if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw cause;
        return { root: input.root, folders };
      }
      for (const entry of entries.toSorted((left, right) => left.name.localeCompare(right.name))) {
        if (!entry.isDirectory()) continue;
        const folderMatch = MUSE_SCREENSHOT_FOLDER_DATE.exec(entry.name);
        if (!folderMatch) continue;
        const path = resolveMuseScreenshotFolder({ root: input.root, folder: entry.name });
        if (path === null) continue;
        const screenshots: Array<MuseScreenshotListing["folders"][number]["screenshots"][number]> =
          [];
        try {
          for (const file of (await NodeFSP.readdir(path)).toSorted((left, right) =>
            left.localeCompare(right),
          )) {
            if (!MUSE_SCREENSHOT_FILE.test(file)) continue;
            const filePath = resolveMuseScreenshotPath({
              root: input.root,
              folder: entry.name,
              fileName: file,
            });
            if (filePath === null) continue;
            const stat = await NodeFSP.stat(filePath).catch(() => null);
            if (stat === null || !stat.isFile() || stat.size > MUSE_SCREENSHOT_MAX_BYTES) continue;
            screenshots.push(statRecord(file, filePath));
          }
        } catch {
          // An unreadable or concurrently removed folder is skipped, not fatal to the listing.
        }
        folders.push({
          name: entry.name,
          version: folderMatch[2]!,
          createdAt: screenshots[0]?.createdAt ?? null,
          screenshots,
        });
      }
      return { root: input.root, folders };
    },
    read: async (requestedFolder, fileName) => {
      let folder = requestedFolder;
      if (!MUSE_SCREENSHOT_FOLDER_DATE.test(folder)) {
        const requestedVersion = /^\d+$/u.test(requestedFolder)
          ? requestedFolder
          : (/^(?:\d{4}-\d{2}-\d{2}-)?v(\d+)$/u.exec(requestedFolder)?.[1] ?? "");
        folder = "";
        if (requestedVersion.length > 0) {
          try {
            folder =
              (await NodeFSP.readdir(input.root)).find((name) => {
                const match = MUSE_SCREENSHOT_FOLDER_DATE.exec(name);
                return match?.[2] === requestedVersion;
              }) ?? "";
          } catch {
            folder = "";
          }
        }
      }
      const path = resolveMuseScreenshotPath({ root: input.root, folder, fileName });
      if (path === null) {
        throw new MuseGatewayError(
          "screenshotNotFound",
          "The requested screenshot is outside the controlled screenshot folders.",
          undefined,
          404,
        );
      }
      const data = await NodeFSP.readFile(path).catch((cause: unknown) => {
        if ((cause as NodeJS.ErrnoException).code === "ENOENT") {
          throw new MuseGatewayError(
            "screenshotNotFound",
            "The screenshot does not exist.",
            undefined,
            404,
          );
        }
        throw cause;
      });
      if (data.byteLength > MUSE_SCREENSHOT_MAX_BYTES) {
        throw new MuseGatewayError(
          "screenshotTooLarge",
          "The screenshot exceeds the 32 MiB transfer limit.",
        );
      }
      const stat = await NodeFSP.stat(path);
      return metadata({
        path,
        sizeBytes: stat.size,
        // @effect-diagnostics-next-line globalDate:off - renders file metadata, not runtime state.
        createdAt: new Date(stat.mtimeMs).toISOString(),
        folder: requestedFolder,
        fileName,
        label: labelFromName(fileName),
        source: "thread",
        threadId: null,
        pageUrl: null,
        imageBase64: data.toString("base64"),
      });
    },
  };
}

const execFileAsync = NodeUtil.promisify(NodeChildProcess.execFile);

/**
 * Captures the 研伴 window on Windows with PrintWindow (the same native approach as the existing
 * WorkBuddy bridge), so the screenshot is the real application page rather than a reconstructed
 * shell. The PNG goes into a temporary file and is read back, never returned over stdout.
 */
const MUSE_WINDOW_CAPTURE_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class MuseWin32Capture {
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr hWnd, bool altTab);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdc, uint flags);
  [DllImport("user32.dll")] private static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  public static bool SetPerMonitorDpiAware() { return SetProcessDpiAwarenessContext(new IntPtr(-4)); }
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
}
"@
try { [void][MuseWin32Capture]::SetPerMonitorDpiAware() } catch {}
$handle = [IntPtr]::Zero
$selected = $null
$bestArea = 0
foreach ($proc in @(Get-Process -ErrorAction SilentlyContinue | Where-Object { try { $_.ProcessName -like '*研伴*' -or $_.MainWindowTitle -like '*研伴*' -or $_.MainWindowTitle -like '*T3 Code*' -or $_.ProcessName -like '*t3code*' } catch { $false } } | Where-Object { $_.MainWindowHandle -ne 0 })) {
  $candidateRect = New-Object MuseWin32Capture+RECT
  if ([MuseWin32Capture]::GetWindowRect($proc.MainWindowHandle, [ref]$candidateRect)) {
    $area = ($candidateRect.Right - $candidateRect.Left) * ($candidateRect.Bottom - $candidateRect.Top)
    if ($area -gt $bestArea) { $bestArea = $area; $handle = $proc.MainWindowHandle; $selected = $proc }
  }
}
if ($handle -eq [IntPtr]::Zero) { throw 'Companion window not found' }
[void][MuseWin32Capture]::ShowWindow($handle, 9)
Start-Sleep -Milliseconds 300
$rect = New-Object MuseWin32Capture+RECT
if (-not [MuseWin32Capture]::GetWindowRect($handle, [ref]$rect)) { throw 'Could not read window bounds' }
$width = $rect.Right - $rect.Left
$height = $rect.Bottom - $rect.Top
if ($width -le 0 -or $height -le 0) { throw 'Window has no visible area' }
$bitmap = New-Object System.Drawing.Bitmap($width, $height)
$graphics = [System.Drawing.Graphics]::FromImage($bitmap)
$stream = New-Object System.IO.MemoryStream
try {
  $hdc = $graphics.GetHdc()
  try { $printed = [MuseWin32Capture]::PrintWindow($handle, $hdc, 2) } finally { $graphics.ReleaseHdc($hdc) }
  if (-not $printed) {
    [void][MuseWin32Capture]::BringWindowToTop($handle)
    [void][MuseWin32Capture]::SetForegroundWindow($handle)
    [MuseWin32Capture]::SwitchToThisWindow($handle, $true)
    Start-Sleep -Milliseconds 700
    $graphics.CopyFromScreen($rect.Left, $rect.Top, 0, 0, (New-Object System.Drawing.Size($width, $height)))
  }
  $bitmap.Save($env:MUSE_CAPTURE_OUT, [System.Drawing.Imaging.ImageFormat]::Png)
  [ordered]@{ width = $width; height = $height; title = if ($selected) { $selected.MainWindowTitle } else { $null }; printed = [bool]$printed } | ConvertTo-Json -Compress
} finally {
  $stream.Dispose(); $graphics.Dispose(); $bitmap.Dispose()
}
`;

async function captureCompanionWindow(): Promise<{
  readonly png: Uint8Array;
  readonly width: number;
  readonly height: number;
  readonly title: string | null;
}> {
  // oxlint-disable-next-line t3code/no-global-process-runtime -- capture runs outside Effect services.
  if (NodeOS.platform() !== "win32") {
    throw new MuseGatewayError(
      "screenshotUnsupported",
      "Window capture is only available on Windows; pass a url to capture a page instead.",
      undefined,
      501,
    );
  }
  const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "muse-window-shot-"));
  const output = NodePath.join(directory, "window.png");
  try {
    const encoded = Buffer.from(MUSE_WINDOW_CAPTURE_SCRIPT, "utf16le").toString("base64");
    const { stdout } = await execFileAsync(
      "powershell.exe",
      ["-STA", "-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
      {
        timeout: 30_000,
        windowsHide: true,
        maxBuffer: 4 * 1024 * 1024,
        env: { ...process.env, MUSE_CAPTURE_OUT: output },
      },
    );
    const png = await NodeFSP.readFile(output);
    if (png.byteLength === 0) throw new Error("empty capture");
    let width = 0;
    let height = 0;
    let title: string | null = null;
    try {
      const parsed = JSON.parse(stdout.trim()) as {
        width?: number;
        height?: number;
        title?: string;
      };
      width = parsed.width ?? 0;
      height = parsed.height ?? 0;
      title = parsed.title ?? null;
    } catch {
      // Metadata is informative only; the PNG is the deliverable.
    }
    return { png: new Uint8Array(png), width, height, title };
  } finally {
    await NodeFSP.rm(directory, { recursive: true, force: true }).catch(() => undefined);
  }
}

async function captureUrlPage(url: string): Promise<Uint8Array> {
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch(
    // oxlint-disable-next-line t3code/no-global-process-runtime -- capture runs outside Effect services.
    NodeOS.platform() === "win32" ? { channel: "msedge", headless: true } : { headless: true },
  );
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 20_000 });
    await page.waitForTimeout(1_000);
    return new Uint8Array(await page.screenshot({ type: "png" }));
  } finally {
    await browser.close().catch(() => undefined);
  }
}

/**
 * Captures the research assistant's current window, or a page Muse names by URL, and saves the
 * PNG only to the versioned Muse screenshot folder. The same signed Tailscale-only controller
 * boundary covers this path; there is no unauthenticated file or browser surface.
 */
export async function captureMuseScreenshot(input: {
  readonly store: MuseScreenshotStore;
  readonly url: string | undefined;
  readonly threadId: string | undefined;
  readonly label: string | undefined;
}): Promise<MuseScreenshot> {
  const captured = await (async () => {
    try {
      if (input.url !== undefined) {
        const png = await captureUrlPage(input.url);
        return { png, width: 1280, height: 800, pageUrl: input.url };
      }
      const window = await captureCompanionWindow();
      return {
        png: window.png,
        width: window.width,
        height: window.height,
        pageUrl: window.title,
      };
    } catch (cause) {
      if (cause instanceof MuseGatewayError) throw cause;
      throw new MuseGatewayError("screenshotCaptureFailed", errorText(cause), undefined, 502);
    }
  })();
  // @effect-diagnostics-next-line globalDate:off - names the screenshot file from the wall clock.
  const stamp = new Date().toISOString();
  const fileName =
    stamp.slice(0, 19).replace(/[-:]/g, "") + "Z-" + (input.label ?? "page") + ".png";
  const path = await input.store.save(fileName, captured.png).catch((cause: unknown) => {
    if (cause instanceof MuseGatewayError) throw cause;
    throw new MuseGatewayError("screenshotSaveFailed", errorText(cause), undefined, 502);
  });
  const stat = await NodeFSP.stat(path);
  return {
    version: input.store.version,
    label: input.label ?? null,
    fileName,
    path,
    sizeBytes: stat.size,
    // @effect-diagnostics-next-line globalDate:off - renders file metadata, not runtime state.
    createdAt: new Date(stat.mtimeMs).toISOString(),
    source: input.url !== undefined ? "url" : "thread",
    threadId: input.threadId ?? null,
    pageUrl: captured.pageUrl,
    imageBase64: Buffer.from(captured.png).toString("base64"),
  };
}
export interface MuseControllerCoreDeps {
  readonly stateDir: string;
  readonly gateway: MuseGateway;
  /** Test seam: the controlled screenshot root (defaults to Desktop/Muse/Screenshots). */
  readonly screenshotRoot?: () => string;
  /** Test seam: shorten the HTTP body-read deadline. */
  readonly bodyReadTimeoutMs?: number;
  readonly pickAddress?: () => string | undefined;
  readonly now?: () => number;
  /** Test seams: replace the real Tailscale listener bind/unbind. */
  readonly bind?: (address: string, port: number) => Promise<void>;
  readonly unbind?: () => Promise<void>;
}

export interface MuseControllerRuntime extends MuseControllerService {
  readonly shutdown: () => Promise<void>;
  /**
   * Retention executor for the dedicated cleanup window. Deletes one previous version folder
   * after acceptance/user review and returns the listing proving only the latest version remains.
   */
  readonly deletePreviousScreenshots: (folder: string) => Promise<MuseScreenshotListing>;
}

interface PersistedConfig {
  readonly version: number;
  readonly port: number;
  readonly publicKeyX: string;
  readonly enabled: boolean;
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
    enabled: persisted.enabled,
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
        enabled: parsed.enabled === true,
      };
    } catch {
      return {
        version: CONFIG_VERSION,
        port: MUSE_DEFAULT_CONFIG.port,
        publicKeyX: MUSE_DEFAULT_PUBLIC_KEY_X,
        enabled: false,
      };
    }
  }

  async function persist(): Promise<void> {
    const record: PersistedConfig = {
      version: CONFIG_VERSION,
      port: state.port,
      publicKeyX: state.publicKeyX,
      enabled: state.enabled,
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

  const createTransportServer = () =>
    createMuseHttpServer({
      gateway: deps.gateway,
      getConfig: () => ({
        enabled: state.enabled,
        port: state.port,
        publicKeyX: state.publicKeyX,
      }),
      getHealth: () => ({
        enabled: state.enabled,
        listening: state.listening,
        port: state.port,
        ...(state.address === undefined ? {} : { address: state.address }),
      }),
      now,
      seenNonces,
      idempotency,
      audit: appendAudit,
      bodyReadTimeoutMs: deps.bodyReadTimeoutMs,
      beginCall: (nowMs) => {
        while (callTimestamps.length > 0 && nowMs - callTimestamps[0]! >= 60_000) {
          callTimestamps.shift();
        }
        // @effect-diagnostics-next-line globalDate:off - renders the injected clock for lastCallAt.
        state.lastCallAt = new Date(nowMs).toISOString();
        if (callTimestamps.length >= MUSE_MAX_CALLS_PER_MINUTE) return false;
        callTimestamps.push(nowMs);
        return true;
      },
    });

  const defaultBind = async (address: string, port: number): Promise<void> => {
    if (server !== null) {
      const previous = server;
      server = null;
      try {
        previous.closeAllConnections?.();
        await new Promise<void>((resolve) => previous.close(() => resolve()));
      } catch {
        // The replacement server below still gets a clean bind.
      }
    }
    const activeServer = createTransportServer();
    server = activeServer;
    try {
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
    } catch (cause) {
      server = null;
      try {
        activeServer.close();
      } catch {
        // The failed listener owns no usable socket.
      }
      throw cause;
    }
  };
  const defaultUnbind = async (): Promise<void> => {
    const activeServer = server;
    server = null;
    if (activeServer === null) return;
    activeServer.closeAllConnections?.();
    await new Promise<void>((resolve) => {
      try {
        activeServer.close(() => resolve());
      } catch {
        resolve();
      }
    });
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
      state.enabled = latest.enabled;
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

  if (state.enabled) {
    void start().catch((cause) => {
      state.listening = false;
      state.address = undefined;
      state.error = errorText(cause);
    });
  }

  /**
   * The only deletion path for Muse screenshots. It is never exposed through the signed HTTP
   * controller surface and must be invoked from the dedicated cleanup controller/window after
   * acceptance and user review. It refuses anything except a whole folder directly in the root.
   */
  const deletePreviousScreenshots = async (folder: string): Promise<MuseScreenshotListing> => {
    const root = deps.screenshotRoot?.() ?? museScreenshotRoot();
    const target = resolveMuseScreenshotFolder({ root, folder });
    if (target === null) {
      throw new Error("Refusing to delete outside the controlled screenshot folders.");
    }
    const current = resolveMuseScreenshotFolder({
      root,
      folder: museScreenshotFolderName(packageJson.version),
    });
    if (current === null || target === current) {
      throw new Error("Refusing to delete the current version's screenshot folder.");
    }
    await NodeFSP.rm(target, { recursive: true, force: true });
    return await makeMuseScreenshotStore({ root, version: packageJson.version }).list();
  };

  return {
    status: () => Effect.sync(buildStatus),
    configure: (input) => Effect.promise(() => applyConfigure(input)),
    reload: () => Effect.promise(applyReload),
    shutdown: () => stop(),
    deletePreviousScreenshots,
  };
}

const MUSE_BODY_READ_TIMEOUT_MS = 15_000;

export interface MuseHttpTransportDeps {
  readonly gateway: MuseGateway;
  readonly getConfig: () => MuseControllerConfig;
  readonly getHealth: () => {
    readonly enabled: boolean;
    readonly listening: boolean;
    readonly port: number;
    readonly address?: string;
  };
  readonly now: () => number;
  readonly seenNonces: Map<string, number>;
  readonly idempotency: Map<string, string>;
  readonly audit: (line: Record<string, unknown>) => Promise<void>;
  /** Reserves a rate-limit slot and records that a request arrived, before its body is read. */
  readonly beginCall: (nowMs: number) => boolean;
  readonly bodyReadTimeoutMs?: number | undefined;
}

type BodyReadResult =
  | { readonly ok: true; readonly body: string }
  | {
      readonly ok: false;
      readonly status: number;
      readonly code: string;
      readonly message: string;
    };

const jsonError = (code: string, message: string) => ({ error: { code, message } });

async function readRequestBody(
  request: NodeHttp.IncomingMessage,
  maxBytes: number,
  timeoutMs: number,
): Promise<BodyReadResult> {
  const declared = Number(request.headers["content-length"] ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) {
    request.resume();
    return {
      ok: false,
      status: 413,
      code: "bodyTooLarge",
      message: "Request body is too large.",
    };
  }
  return await new Promise<BodyReadResult>((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    let timer: ReturnType<typeof setTimeout>;
    const finish = (result: BodyReadResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    // @effect-diagnostics-next-line globalTimers:off - bounds the raw Node HTTP body read.
    timer = setTimeout(() => {
      // Respond with JSON first; the connection-close header ends the socket after the reply.
      finish({
        ok: false,
        status: 408,
        code: "bodyTimeout",
        message: "The request body was not received in time.",
      });
    }, timeoutMs);
    request.on("data", (chunk: Buffer) => {
      if (settled) return;
      size += chunk.length;
      if (size > maxBytes) {
        chunks.length = 0;
        request.pause();
        finish({
          ok: false,
          status: 413,
          code: "bodyTooLarge",
          message: "Request body is too large.",
        });
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => finish({ ok: true, body: Buffer.concat(chunks).toString("utf8") }));
    request.on("error", () =>
      finish({
        ok: false,
        status: 400,
        code: "bodyReadFailed",
        message: "The request body could not be read.",
      }),
    );
    request.on("aborted", () =>
      finish({
        ok: false,
        status: 400,
        code: "bodyReadFailed",
        message: "The request was aborted.",
      }),
    );
    request.on("close", () => {
      if (!request.complete) {
        finish({
          ok: false,
          status: 400,
          code: "bodyReadFailed",
          message: "The request was aborted.",
        });
      }
    });
  });
}

function createMuseHttpHandler(deps: MuseHttpTransportDeps): NodeHttp.RequestListener {
  return (request, response) => {
    void (async () => {
      let path = "/";
      try {
        const url = new URL(request.url ?? "/", "http://muse.local");
        path = url.pathname;
        if (
          request.method === "GET" &&
          (path === `${MUSE_PATH_PREFIX}/health` || path === "/health")
        ) {
          respondJson(response, 200, { ok: true, ...deps.getHealth() });
          return;
        }
        const nowMs = deps.now();
        if (!deps.beginCall(nowMs)) {
          respondJson(
            response,
            429,
            jsonError("rateLimited", "Too many Muse controller requests; retry after a minute."),
          );
          await deps.audit({
            action: "http",
            method: request.method ?? "GET",
            path,
            status: 429,
            result: "rejected",
          });
          return;
        }
        const body = await readRequestBody(
          request,
          MUSE_MAX_BODY_BYTES,
          deps.bodyReadTimeoutMs ?? MUSE_BODY_READ_TIMEOUT_MS,
        );
        if (!body.ok) {
          respondJson(response, body.status, jsonError(body.code, body.message));
          await deps.audit({
            action: "http",
            method: request.method ?? "GET",
            path,
            status: body.status,
            result: "rejected",
          });
          return;
        }
        const headers: Record<string, string | undefined> = {};
        for (const [key, value] of Object.entries(request.headers)) {
          headers[key] = Array.isArray(value) ? value[0] : value;
        }
        const result = await handleMuseRequest({
          request: {
            method: request.method ?? "GET",
            path,
            query: url.searchParams,
            headers,
            body: body.body,
          },
          config: deps.getConfig(),
          gateway: deps.gateway,
          seenNonces: deps.seenNonces,
          idempotency: deps.idempotency,
          nowMs,
          audit: deps.audit,
        });
        respondJson(response, result.status, result.body);
        await deps.audit({
          action: "http",
          method: request.method ?? "GET",
          path,
          status: result.status,
          result: result.status < 400 ? "ok" : "error",
        });
      } catch {
        respondJson(
          response,
          500,
          jsonError("requestFailed", "The Muse controller request failed."),
        );
        await deps.audit({
          action: "http",
          method: request.method ?? "GET",
          path,
          status: 500,
          result: "error",
          error: "requestFailed",
        });
      }
    })();
  };
}

export function createMuseHttpServer(deps: MuseHttpTransportDeps): NodeHttp.Server {
  const server = NodeHttp.createServer(createMuseHttpHandler(deps));
  // A bounded request read and a JSON clientError response keep a malformed or stalled
  // request from becoming an empty reply.
  server.headersTimeout = 30_000;
  server.requestTimeout = 90_000;
  server.keepAliveTimeout = 1_000;
  server.on("clientError", (cause, socket) => {
    if (!socket.writable) {
      socket.destroy();
      return;
    }
    const payload = JSON.stringify(
      jsonError("badRequest", "The HTTP request could not be parsed."),
    );
    socket.end(
      `HTTP/1.1 400 Bad Request\r\ncontent-type: application/json; charset=utf-8\r\ncontent-length: ${Buffer.byteLength(payload)}\r\nconnection: close\r\n\r\n${payload}`,
    );
  });
  return server;
}

function respondJson(response: NodeHttp.ServerResponse, status: number, body: unknown): void {
  if (response.writableEnded) return;
  let payload: string;
  try {
    payload = JSON.stringify(body);
  } catch {
    status = 500;
    payload = JSON.stringify(
      jsonError("serializationFailed", "The response could not be serialized."),
    );
  }
  try {
    if (!response.headersSent) {
      response.writeHead(status, {
        "content-type": "application/json; charset=utf-8",
        "content-length": String(Buffer.byteLength(payload, "utf8")),
        "cache-control": "no-store",
        // A fresh connection for every response cannot leave a half-dead keep-alive socket.
        connection: "close",
      });
    }
    response.end(payload);
  } catch {
    try {
      response.destroy();
    } catch {
      // The socket is already unusable.
    }
  }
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
    const screenshotStore = makeMuseScreenshotStore({
      root: museScreenshotRoot(),
      version: packageJson.version,
    });
    const screenshotGateway = makeMuseGateway({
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
      screenshot: (input) =>
        Effect.tryPromise({
          try: () =>
            captureMuseScreenshot({
              store: screenshotStore,
              threadId: input.threadId,
              url: input.url,
              label: input.label,
            }),
          catch: (cause) =>
            cause instanceof MuseGatewayError
              ? cause
              : new MuseGatewayError("screenshotCaptureFailed", errorText(cause), undefined, 502),
        }),
      listScreenshots: () =>
        Effect.tryPromise({
          try: () => screenshotStore.list(),
          catch: (cause) =>
            new MuseGatewayError("screenshotListFailed", errorText(cause), undefined, 502),
        }),
      readScreenshot: (version, fileName) =>
        Effect.tryPromise({
          try: async (): Promise<MuseScreenshot> => {
            const shot = await screenshotStore.read(version, fileName);
            return { ...shot, source: "thread", threadId: null, pageUrl: null };
          },
          catch: (cause) =>
            cause instanceof MuseGatewayError
              ? cause
              : new MuseGatewayError("screenshotReadFailed", errorText(cause), undefined, 502),
        }),
    });
    const runtime = makeMuseControllerCore({
      stateDir: config.stateDir,
      gateway: screenshotGateway,
    });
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
