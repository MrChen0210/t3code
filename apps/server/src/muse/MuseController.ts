// @effect-diagnostics nodeBuiltinImport:off - a controller-owned HTTP listener and its state files.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodePath from "node:path";

import {
  ChatAttachmentId,
  CommandId as CommandIdSchema,
  type ChatAttachment,
  type MuseConfigureInput,
  type MuseControllerStatus,
  MessageId as MessageIdSchema,
  type ModelSelection,
  type MuseActivityEntry,
  type MuseActivityResult,
  type MuseThreadListResult,
  type MuseThreadSummary,
  type MuseWindowListResult,
  type MuseWindowSummary,
  type OrchestrationV2AppThread,
  type OrchestrationV2StoredEvent,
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
  type DesktopUpdateState,
} from "@t3tools/contracts";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import {
  IdAllocatorV2,
  layer as IdAllocatorLayer,
} from "@t3tools/provider-core/server/IdAllocator";
import { DateTime } from "effect";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import packageJson from "../../package.json" with { type: "json" };
import { deletePendingAttachment } from "../assets/AttachmentUpload.ts";
import {
  attachmentFileExtension,
  createPendingAttachmentId,
  resolveAttachmentPath,
} from "../attachmentStore.ts";
import * as ServerConfig from "../config.ts";
import * as DesktopAppUpdate from "../desktopUpdate/DesktopAppUpdate.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as AttachmentClaims from "../orchestration-v2/AttachmentClaims.ts";
import type { ThreadLaunchInput } from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagementService from "../orchestration-v2/ThreadManagementService.ts";
import * as DocumentText from "../provider/DocumentText.ts";
import { MUSE_DEFAULT_PUBLIC_KEY_X } from "./MuseAuth.ts";
import {
  defaultMuseStatus,
  handleMuseRequest,
  type MuseCapabilities,
  MUSE_COMMANDS,
  MUSE_DEFAULT_CONFIG,
  MUSE_DEFAULT_PORT,
  MUSE_MAX_CALLS_PER_MINUTE,
  MUSE_PATH_PREFIX,
  type MuseControllerConfig,
  type MuseControllerFailureKind,
  type MuseAttachmentUploadFile,
  type MuseGateway,
  MuseGatewayError,
  museMaxBodyBytes,
  museFingerprint,
  type MuseSwitchModelResult,
  type MuseThreadProgress,
  type MuseUpdateRestartResult,
  type MuseUpdateStatus,
  pickTailscaleAddress,
} from "./MuseHttp.ts";

export interface MuseControllerService {
  readonly status: () => Effect.Effect<MuseControllerStatus>;
  readonly configure: (input: MuseConfigureInput) => Effect.Effect<MuseControllerStatus>;
  readonly reload: () => Effect.Effect<MuseControllerStatus>;
  readonly activity: (input?: {
    readonly limit?: number | undefined;
    readonly since?: string | undefined;
  }) => Effect.Effect<MuseActivityResult>;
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
const MUSE_HEALTH_PROBE_TIMEOUT_MS = 1_500;

/** A loopback probe through the bound Tailscale address, so a dead socket is not reported as up. */
function probeMuseHealth(address: string, port: number): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value: boolean) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const request = NodeHttp.get(
      {
        host: address,
        port,
        path: `${MUSE_PATH_PREFIX}/health`,
        timeout: MUSE_HEALTH_PROBE_TIMEOUT_MS,
        headers: { connection: "close" },
      },
      (response) => {
        response.resume();
        finish(response.statusCode === 200);
      },
    );
    request.on("timeout", () => {
      request.destroy();
      finish(false);
    });
    request.on("error", () => finish(false));
  });
}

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

export function mapMuseUpdateStatus(input: {
  readonly available: boolean;
  readonly state: DesktopUpdateState | null;
  readonly fallbackVersion: string;
}): MuseUpdateStatus {
  const state = input.state;
  const offeredVersion = state?.downloadedVersion ?? state?.availableVersion ?? null;
  return {
    supported: input.available,
    currentVersion: state?.currentVersion ?? input.fallbackVersion,
    status: state?.status ?? (input.available ? "idle" : "unavailable"),
    updateAvailable: offeredVersion !== null && offeredVersion !== state?.currentVersion,
    availableVersion: state?.availableVersion ?? null,
    downloadedVersion: state?.downloadedVersion ?? null,
    downloadPercent: state?.downloadPercent ?? null,
    checkedAt: state?.checkedAt ?? null,
    message: state?.message ?? null,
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

interface ActivityThreadInfo {
  readonly title: string;
  readonly projectId: string;
}

/**
 * Builds metadata-only operation records from the shared event store. Message bodies and
 * credentials are never read: entries keep thread title, action, source, time and model only.
 */
export function mapRecentActivity(input: {
  readonly events: ReadonlyArray<OrchestrationV2StoredEvent>;
  readonly threads: ReadonlyArray<{ readonly thread: OrchestrationV2AppThread }>;
  readonly limit?: number;
  readonly since?: string;
}): MuseActivityResult {
  const threadInfo = new Map<string, ActivityThreadInfo>(
    input.threads.map(({ thread }) => [
      String(thread.id),
      { title: thread.title, projectId: String(thread.projectId) },
    ]),
  );
  const previousRunStatus = new Map<string, string>();
  const seen = new Set<string>();
  const entries: Array<MuseActivityEntry> = [];

  const sourceOf = (commandId: string | null): "user" | "muse" | null => {
    if (commandId?.startsWith("command:muse:")) return "muse";
    if (
      commandId === null ||
      commandId.startsWith("server:") ||
      commandId.startsWith("provider:")
    ) {
      return null;
    }
    return "user";
  };
  const push = (
    stored: OrchestrationV2StoredEvent,
    action: MuseActivityEntry["action"],
    extra?: {
      readonly modelSelection?: MuseActivityEntry["modelSelection"];
      readonly detail?: string;
    },
  ) => {
    const event = stored.event;
    const source = sourceOf(stored.commandId);
    if (source === null) return;
    const key = `${stored.sequence}:${action}:${String(event.threadId)}`;
    if (seen.has(key)) return;
    seen.add(key);
    const info = threadInfo.get(String(event.threadId));
    entries.push({
      id: key,
      at: DateTime.formatIso(event.occurredAt),
      threadId: String(event.threadId),
      threadTitle: info?.title ?? "Unknown thread",
      projectId: info?.projectId ?? "",
      action,
      source,
      ...(extra?.modelSelection === undefined ? {} : { modelSelection: extra.modelSelection }),
      ...(extra?.detail === undefined ? {} : { detail: extra.detail }),
    });
  };

  for (const stored of input.events) {
    const event = stored.event;
    switch (event.type) {
      case "thread.created": {
        threadInfo.set(String(event.threadId), {
          title: event.payload.title,
          projectId: String(event.payload.projectId),
        });
        push(stored, "thread.create");
        break;
      }
      case "thread.archived":
      case "thread.unarchived":
      case "thread.restored":
      case "thread.deleted": {
        threadInfo.set(String(event.threadId), {
          title: event.payload.title,
          projectId: String(event.payload.projectId),
        });
        push(
          stored,
          event.type === "thread.archived"
            ? "thread.archive"
            : event.type === "thread.unarchived" || event.type === "thread.restored"
              ? "thread.restore"
              : "thread.delete",
        );
        break;
      }
      case "thread.metadata-updated": {
        const previous = threadInfo.get(String(event.threadId))?.title;
        threadInfo.set(String(event.threadId), {
          title: event.payload.title,
          projectId: String(event.payload.projectId),
        });
        if (previous !== undefined && previous !== event.payload.title) {
          push(stored, "thread.rename", {
            detail: `${previous} ? ${event.payload.title}`,
          });
        }
        break;
      }
      case "thread.model-selection-updated":
      case "thread.provider-switched": {
        push(stored, "thread.switch-model", { modelSelection: event.payload.modelSelection });
        break;
      }
      case "message.updated": {
        if (event.payload.role !== "user") break;
        if (seen.has(`message:${String(event.payload.id)}`)) break;
        seen.add(`message:${String(event.payload.id)}`);
        push(stored, "thread.message");
        break;
      }
      case "turn-item.updated": {
        if (event.payload.type !== "run_interrupt_request") break;
        push(stored, "thread.interrupt");
        break;
      }
      case "run.updated": {
        const previous = previousRunStatus.get(String(event.payload.id));
        previousRunStatus.set(String(event.payload.id), event.payload.status);
        if (
          event.payload.status === "cancelled" &&
          (previous === "queued" || previous === "preparing" || previous === "starting")
        ) {
          const key = `interrupt:${String(event.payload.id)}`;
          if (!seen.has(key)) {
            seen.add(key);
            push(stored, "thread.interrupt");
          }
        }
        break;
      }
      default:
        break;
    }
  }

  const since = input.since;
  return {
    entries: entries
      .filter((entry) => since === undefined || entry.at >= since)
      .toSorted((left, right) => right.at.localeCompare(left.at))
      .slice(0, Math.min(Math.max(input.limit ?? 200, 1), 1_000)),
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

const ACTIVE_RUN_STATUSES: ReadonlySet<string> = new Set([
  "preparing",
  "starting",
  "running",
  "waiting",
]);

function latestRunOf(
  projection: OrchestrationV2ThreadProjection,
): OrchestrationV2ThreadProjection["runs"][number] | undefined {
  return projection.runs.toSorted((left, right) => right.ordinal - left.ordinal)[0];
}

function latestActiveRunOf(
  projection: OrchestrationV2ThreadProjection,
): OrchestrationV2ThreadProjection["runs"][number] | undefined {
  return projection.runs
    .filter((run) => ACTIVE_RUN_STATUSES.has(run.status))
    .toSorted((left, right) => right.ordinal - left.ordinal)[0];
}

/** Delivery order, so an in-place switch retargets the run that will start next first. */
function queuedRunsInOrder(
  projection: OrchestrationV2ThreadProjection,
): ReadonlyArray<OrchestrationV2ThreadProjection["runs"][number]> {
  return projection.runs
    .filter((run) => run.status === "queued")
    .toSorted(
      (left, right) =>
        (left.queuePosition ?? left.ordinal) - (right.queuePosition ?? right.ordinal),
    );
}

function runHead(run: { readonly status: string; readonly ordinal: number }): {
  readonly status: string;
  readonly ordinal: number;
} {
  return { status: run.status, ordinal: run.ordinal };
}

function busyThreadError(
  threadId: string,
  run: { readonly status: string; readonly ordinal: number },
  projection: OrchestrationV2ThreadProjection,
  hint = "Wait for the run to finish, then retry; a queued run can be switched in place, and an active run keeps running while the new model applies to its next turn.",
): MuseGatewayError {
  return new MuseGatewayError(
    "threadBusy",
    `Thread '${threadId}' has an active run (status: ${run.status}, ordinal: ${run.ordinal}); this model change would interrupt it.`,
    hint,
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

type MuseThreadEntry = {
  readonly thread: OrchestrationV2AppThread;
  readonly latestRun: { readonly status: string; readonly ordinal: number } | null;
};

/** When the user last had this window in front of them, server clock. */
function museThreadPresenceMs(thread: OrchestrationV2AppThread): number | null {
  const openedAt = thread.opens?.openedAt;
  if (typeof openedAt === "number" && Number.isFinite(openedAt)) return openedAt;
  return thread.lastVisitedAt === null ? null : DateTime.toEpochMillis(thread.lastVisitedAt);
}

function museThreadOpenedAt(thread: OrchestrationV2AppThread): string | null {
  const openedAt = thread.opens?.openedAt;
  return typeof openedAt === "number" && Number.isFinite(openedAt)
    ? DateTime.formatIso(DateTime.makeUnsafe(openedAt))
    : null;
}

/** The non-deleted window whose open/visit is newest. */
function selectCurrentMuseThreadId(entries: ReadonlyArray<MuseThreadEntry>): string | null {
  let currentId: string | null = null;
  let latestMs = Number.NEGATIVE_INFINITY;
  for (const { thread } of entries) {
    if (thread.deletedAt !== null) continue;
    const presenceMs = museThreadPresenceMs(thread);
    if (presenceMs === null || presenceMs <= latestMs) continue;
    latestMs = presenceMs;
    currentId = String(thread.id);
  }
  return currentId;
}

function museThreadSummary(
  { thread, latestRun }: MuseThreadEntry,
  projectTitle: ReadonlyMap<string, string>,
): MuseThreadSummary {
  return {
    threadId: String(thread.id),
    projectId: String(thread.projectId),
    projectTitle: projectTitle.get(String(thread.projectId)) ?? "",
    title: thread.title,
    modelSelection: thread.modelSelection ?? null,
    runStatus: latestRun?.status ?? "idle",
    visible: thread.deletedAt === null && thread.archivedAt === null,
    archivedAt: thread.archivedAt === null ? null : DateTime.formatIso(thread.archivedAt),
    deletedAt: thread.deletedAt === null ? null : DateTime.formatIso(thread.deletedAt),
    lastActivityAt: DateTime.formatIso(thread.updatedAt),
  };
}

export interface MuseGatewayServices {
  readonly runEffect: <A, E>(effect: Effect.Effect<A, E, never>) => Promise<A>;
  readonly listProjects: () => Effect.Effect<
    ReadonlyArray<OrchestrationProjectShell>,
    MuseGatewayError
  >;
  readonly listAllThreads?: () => Effect.Effect<
    ReadonlyArray<{
      readonly thread: OrchestrationV2AppThread;
      readonly latestRun: { readonly status: string; readonly ordinal: number } | null;
    }>,
    MuseGatewayError
  >;
  readonly readRecentStoredEvents?: (
    limit?: number,
  ) => Effect.Effect<ReadonlyArray<OrchestrationV2StoredEvent>, MuseGatewayError>;
  readonly listProviders: Effect.Effect<ReadonlyArray<ServerProvider>>;
  readonly launch: (
    input: ThreadLaunchInput,
  ) => Effect.Effect<{ readonly threadId: ThreadId }, MuseGatewayError>;
  readonly getThreadProjection: (
    threadId: ThreadId,
  ) => Effect.Effect<OrchestrationV2ThreadProjection, MuseGatewayError>;
  readonly dispatch: (command: OrchestrationV2Command) => Effect.Effect<void, MuseGatewayError>;
  readonly storeAttachment?: (
    file: MuseAttachmentUploadFile,
  ) => Effect.Effect<ChatAttachment, MuseGatewayError>;
  readonly discardAttachment?: (attachmentId: string) => Effect.Effect<void, MuseGatewayError>;
  readonly interrupt: (input: {
    readonly projectId: ProjectId;
    readonly commandId: CommandId;
    readonly threadId: ThreadId;
  }) => Effect.Effect<void, MuseGatewayError>;
  readonly getUpdateStatus?: () => Effect.Effect<MuseUpdateStatus, MuseGatewayError>;
  readonly restartUpdate?: () => Effect.Effect<MuseUpdateRestartResult, MuseGatewayError>;
}

/** Wraps the real orchestration services in the plain-Promise gateway the HTTP layer consumes. */
export function makeMuseGateway(deps: MuseGatewayServices): MuseGateway {
  const readThreadList = async () => {
    const [shells, entries] = await Promise.all([
      deps.runEffect(deps.listProjects()),
      deps.listAllThreads === undefined
        ? Promise.resolve([])
        : deps.runEffect(deps.listAllThreads()),
    ]);
    const projects: MuseThreadListResult["projects"] = shells.map((shell) => ({
      projectId: String(shell.id),
      title: shell.title,
      workspaceRoot: shell.workspaceRoot,
    }));
    const projectTitle = new Map(projects.map((project) => [project.projectId, project.title]));
    return { projects, entries, projectTitle };
  };

  return {
    capabilities: async () => {
      const [shells, providers] = await Promise.all([
        deps.runEffect(deps.listProjects()),
        deps.runEffect(deps.listProviders),
      ]);
      return mapCapabilities({ shells, providers });
    },
    listThreads: async () => {
      const { projects, entries, projectTitle } = await readThreadList();
      return {
        projects,
        threads: entries.map((entry) => museThreadSummary(entry, projectTitle)),
      } satisfies MuseThreadListResult;
    },
    listWindows: async () => {
      const { projects, entries, projectTitle } = await readThreadList();
      const currentWindowId = selectCurrentMuseThreadId(entries);
      const windows: ReadonlyArray<MuseWindowSummary> = entries.map((entry) => ({
        ...museThreadSummary(entry, projectTitle),
        current: String(entry.thread.id) === currentWindowId,
        lastOpenedAt: museThreadOpenedAt(entry.thread),
      }));
      return { projects, windows, currentWindowId } satisfies MuseWindowListResult;
    },
    currentWindow: async () => {
      const { entries, projectTitle } = await readThreadList();
      const currentWindowId = selectCurrentMuseThreadId(entries);
      if (currentWindowId === null) return null;
      const entry = entries.find(({ thread }) => String(thread.id) === currentWindowId);
      if (entry === undefined) return null;
      return {
        ...museThreadSummary(entry, projectTitle),
        current: true,
        lastOpenedAt: museThreadOpenedAt(entry.thread),
      } satisfies MuseWindowSummary;
    },
    listActivity: async (input) => {
      const [entries, events] = await Promise.all([
        deps.listAllThreads === undefined
          ? Promise.resolve([])
          : deps.runEffect(deps.listAllThreads()),
        deps.readRecentStoredEvents === undefined
          ? Promise.resolve([])
          : deps.runEffect(deps.readRecentStoredEvents(5_000)),
      ]);
      return mapRecentActivity({
        events,
        threads: entries.map(({ thread }) => ({ thread })),
        ...(input?.limit === undefined ? {} : { limit: input.limit }),
        ...(input?.since === undefined ? {} : { since: input.since }),
      });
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
    sendMessage: async (threadId, text, attachments) => {
      const typedThreadId = ThreadIdSchema.make(threadId);
      const beforeSend = await deps.runEffect(deps.getThreadProjection(typedThreadId));
      await ensureMuseThreadVisible(deps, typedThreadId, beforeSend);
      const command: OrchestrationV2Command = {
        type: "message.dispatch",
        commandId: CommandIdSchema.make(`command:muse:send:${NodeCrypto.randomUUID()}`),
        threadId: ThreadIdSchema.make(threadId),
        messageId: MessageIdSchema.make(`message:muse:send:${NodeCrypto.randomUUID()}`),
        text,
        attachments: [...attachments],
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
      const previousModelSelection = visibleProjection.thread.modelSelection;
      const activeRun = latestActiveRunOf(visibleProjection);
      const queuedRuns = queuedRunsInOrder(visibleProjection);
      const message = input.message;
      const switchedRunIds: Array<string> = [];
      let appliesTo: MuseSwitchModelResult["appliesTo"] | undefined;

      try {
        if (queuedRuns.length > 0) {
          // A queued run has not started, so retarget its message and model in place. This keeps
          // the original message exactly once instead of cancelling and racing a re-enqueue.
          for (const run of queuedRuns) {
            const queuedMessage = visibleProjection.messages.find(
              (candidate) => candidate.id === run.userMessageId && candidate.role === "user",
            );
            if (
              queuedMessage === undefined ||
              queuedMessage.delegatedCompletion !== undefined ||
              queuedMessage.notification !== undefined ||
              queuedMessage.context?.guest !== undefined
            ) {
              continue;
            }
            await deps.runEffect(
              deps.dispatch({
                type: "queued-run.edit",
                commandId: CommandIdSchema.make(
                  `command:muse:switch-queued:${NodeCrypto.randomUUID()}`,
                ),
                threadId: typedThreadId,
                runId: run.id,
                text: queuedMessage.text,
                attachments: [...queuedMessage.attachments],
                ...(queuedMessage.context === undefined ? {} : { context: queuedMessage.context }),
                modelSelection,
              }),
            );
            switchedRunIds.push(String(run.id));
          }
          if (switchedRunIds.length === 0 && activeRun === undefined) {
            throw new MuseGatewayError(
              "switchModelFailed",
              `Thread '${input.threadId}' has no editable queued run to switch.`,
              "Interrupt the queued run, then send the message again with the new model.",
              409,
              { threadId: input.threadId, run: latestRunOf(visibleProjection) ?? null },
            );
          }
          if (switchedRunIds.length > 0) {
            // A different provider cannot own the live thread while its current run is active;
            // the queued run itself already carries the new selection and will hand off when it
            // starts. Same-provider changes may also update the live session for later turns.
            if (
              activeRun === undefined ||
              String(activeRun.providerInstanceId) === input.providerInstanceId
            ) {
              if (!modelSelectionsEqual(previousModelSelection, modelSelection)) {
                await deps.runEffect(
                  deps.dispatch({
                    type: "thread.model-selection.set",
                    commandId: CommandIdSchema.make(
                      `command:muse:switch:${NodeCrypto.randomUUID()}`,
                    ),
                    threadId: typedThreadId,
                    modelSelection,
                  }),
                );
              }
            }
            appliesTo = "queuedRun";
          }
        }
        if (appliesTo === undefined && activeRun !== undefined) {
          if (String(activeRun.providerInstanceId) !== input.providerInstanceId) {
            throw busyThreadError(
              input.threadId,
              runHead(activeRun),
              visibleProjection,
              "The current run is not interrupted. Wait for it to settle before switching providers, or pick a model on the same provider to apply it to the next turn.",
            );
          }
          // Same-provider changes are applied to the live session when the adapter supports it;
          // otherwise the thread keeps the new selection for its next turn.
          await deps.runEffect(
            deps.dispatch({
              type: "thread.model-selection.set",
              commandId: CommandIdSchema.make(`command:muse:switch:${NodeCrypto.randomUUID()}`),
              threadId: typedThreadId,
              modelSelection,
            }),
          );
          appliesTo = "nextTurn";
        }
        if (appliesTo === undefined && message === undefined) {
          await deps.runEffect(
            deps.dispatch({
              type: "thread.model-selection.set",
              commandId: CommandIdSchema.make(`command:muse:switch:${NodeCrypto.randomUUID()}`),
              threadId: typedThreadId,
              modelSelection,
            }),
          );
          appliesTo = "immediate";
        }
        if (appliesTo === undefined) appliesTo = "immediate";

        if (message !== undefined) {
          await deps.runEffect(
            deps.dispatch({
              type: "message.dispatch",
              commandId: CommandIdSchema.make(`command:muse:switch:${NodeCrypto.randomUUID()}`),
              threadId: typedThreadId,
              messageId: MessageIdSchema.make(`message:muse:switch:${NodeCrypto.randomUUID()}`),
              text: message,
              attachments: [...(input.attachments ?? [])],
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
        // A queued run may have started between the projection read and the edit. Report the
        // active run instead of leaving the caller unsure whether a partial switch landed.
        let after: OrchestrationV2ThreadProjection | null = null;
        try {
          after = await deps.runEffect(deps.getThreadProjection(typedThreadId));
        } catch {
          after = null;
        }
        const raced = after === null ? undefined : latestActiveRunOf(after);
        if (raced !== undefined && after !== null && activeRun === undefined) {
          throw busyThreadError(input.threadId, runHead(raced), after);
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
        // The dispatched command carries this selection into the run. The thread projection
        // catches up when the run starts, so return the requested value instead of a stale read.
        modelSelection,
        appliesTo,
        switchedRunIds,
        messageSent: message !== undefined,
        run: progress.run,
        messageCount: after.messages.length,
        runCount: after.runs.length,
      };
      return result;
    },
    storeAttachments: async (files) => {
      if (deps.storeAttachment === undefined) {
        throw new MuseGatewayError(
          "attachmentStoreFailed",
          "Attachment storage is not configured for this controller.",
          undefined,
          501,
        );
      }
      const stored: Array<ChatAttachment> = [];
      try {
        for (const file of files) {
          stored.push(await deps.runEffect(deps.storeAttachment(file)));
        }
        return stored;
      } catch (cause) {
        if (deps.discardAttachment !== undefined) {
          for (const attachment of stored) {
            await deps
              .runEffect(deps.discardAttachment(String(attachment.id)))
              .catch(() => undefined);
          }
        }
        if (cause instanceof MuseGatewayError) throw cause;
        throw new MuseGatewayError("attachmentStoreFailed", errorText(cause), undefined, 502);
      }
    },
    discardAttachment: async (attachmentId) => {
      if (deps.discardAttachment === undefined) {
        throw new MuseGatewayError(
          "attachmentStoreFailed",
          "Attachment storage is not configured for this controller.",
          undefined,
          501,
        );
      }
      await deps.runEffect(deps.discardAttachment(attachmentId));
    },
    interrupt: async (threadId) => {
      const typedThreadId = ThreadIdSchema.make(threadId);
      const projection = await deps.runEffect(deps.getThreadProjection(typedThreadId));
      try {
        const activeRun = latestActiveRunOf(projection);
        const queuedRuns = queuedRunsInOrder(projection);
        if (activeRun === undefined && queuedRuns.length > 0) {
          // An accepted interrupt that leaves a queued run behind is a lie: cancel every queued
          // run so the thread actually leaves the queue and can be continued on a new model.
          for (const run of queuedRuns) {
            await deps.runEffect(
              deps.dispatch({
                type: "queued-run.cancel",
                commandId: CommandIdSchema.make(
                  `command:muse:interrupt-queued:${NodeCrypto.randomUUID()}`,
                ),
                threadId: typedThreadId,
                runId: run.id,
              }),
            );
          }
          return;
        }
        await deps.runEffect(
          deps.interrupt({
            projectId: projection.thread.projectId,
            commandId: CommandIdSchema.make(`command:muse:interrupt:${NodeCrypto.randomUUID()}`),
            threadId: typedThreadId,
          }),
        );
      } catch (cause) {
        if (cause instanceof MuseGatewayError) throw cause;
        throw new MuseGatewayError("interruptFailed", errorText(cause), undefined, 502);
      }
    },
    getUpdateStatus: async () => {
      if (deps.getUpdateStatus === undefined) {
        throw new MuseGatewayError(
          "updateUnavailable",
          "This T3 Code host cannot report desktop app updates.",
          "Run T3 Code from the desktop app on this machine to enable updates.",
          409,
        );
      }
      return await deps.runEffect(deps.getUpdateStatus());
    },
    restartUpdate: async () => {
      if (deps.restartUpdate === undefined) {
        throw new MuseGatewayError(
          "updateUnavailable",
          "This T3 Code host cannot restart to update.",
          "Run T3 Code from the desktop app on this machine to enable updates.",
          409,
        );
      }
      return await deps.runEffect(deps.restartUpdate());
    },
  };
}

export interface MuseControllerCoreDeps {
  readonly stateDir: string;
  readonly gateway: MuseGateway;
  /** Test seam: shorten the HTTP body-read deadline. */
  readonly bodyReadTimeoutMs?: number;
  readonly pickAddress?: () => string | undefined;
  readonly now?: () => number;
  /** Test seams: replace the real Tailscale listener bind/unbind and health probe. */
  readonly bind?: (address: string, port: number) => Promise<void>;
  readonly unbind?: () => Promise<void>;
  readonly probe?: (address: string, port: number) => Promise<boolean>;
  /** Zero disables the periodic self-check; tests call checkHealth directly. */
  readonly selfCheckIntervalMs?: number;
}

export interface MuseControllerRuntime extends MuseControllerService {
  readonly checkHealth: () => Promise<void>;
  readonly shutdown: () => Promise<void>;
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
    lastSuccessAt: undefined as string | undefined,
    lastFailureAt: undefined as string | undefined,
    lastFailureKind: undefined as MuseControllerFailureKind | undefined,
    lastFailureMessage: undefined as string | undefined,
    reachable: undefined as boolean | undefined,
    healthCheckedAt: undefined as string | undefined,
    healthError: undefined as string | undefined,
    recoveredAt: undefined as string | undefined,
    addressChangedFrom: undefined as string | undefined,
    portChangedFrom: undefined as number | undefined,
    error: undefined as string | undefined,
  };
  const seenNonces = new Map<string, number>();
  const idempotency = new Map<string, string>();
  const callTimestamps: number[] = [];

  let server: NodeHttp.Server | null = null;
  let pendingStart: Promise<void> | null = null;
  let consecutiveProbeFailures = 0;
  let selfCheckTimer: ReturnType<typeof setInterval> | null = null;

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
        ...(state.lastCallAt === undefined ? {} : { lastCallAt: state.lastCallAt }),
        ...(state.lastSuccessAt === undefined ? {} : { lastSuccessAt: state.lastSuccessAt }),
        ...(state.lastFailureAt === undefined ? {} : { lastFailureAt: state.lastFailureAt }),
        ...(state.lastFailureKind === undefined ? {} : { lastFailureKind: state.lastFailureKind }),
        ...(state.reachable === undefined ? {} : { reachable: state.reachable }),
        ...(state.healthCheckedAt === undefined ? {} : { healthCheckedAt: state.healthCheckedAt }),
        ...(state.recoveredAt === undefined ? {} : { recoveredAt: state.recoveredAt }),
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
      finishCall: ({ status, body }) => {
        // @effect-diagnostics-next-line globalDate:off - renders the injected clock.
        const at = new Date(now()).toISOString();
        if (status < 400) {
          state.lastSuccessAt = at;
          return;
        }
        state.lastFailureAt = at;
        state.lastFailureKind =
          status === 401 ? "signature" : status >= 500 ? "internal" : "request";
        const record =
          typeof body === "object" && body !== null
            ? (body as { readonly error?: { readonly message?: unknown } }).error
            : undefined;
        state.lastFailureMessage =
          typeof record?.message === "string" && record.message.length > 0
            ? record.message.slice(0, 300)
            : `HTTP ${status}`;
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
    // The socket can die after a successful listen (Tailscale restart, OS sleep). Clear the
    // reported state and let the self-check rebind instead of claiming we are still listening.
    activeServer.on("close", () => {
      if (server !== activeServer) return;
      state.listening = false;
      state.address = undefined;
      state.reachable = false;
    });
    activeServer.on("error", (cause) => {
      if (server !== activeServer) return;
      state.listening = false;
      state.address = undefined;
      state.reachable = false;
      // @effect-diagnostics-next-line globalDate:off - renders the injected clock.
      state.lastFailureAt = new Date(now()).toISOString();
      state.lastFailureKind = "binding";
      state.lastFailureMessage = errorText(cause).slice(0, 300);
    });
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
        // The next self-check decides reachability; do not claim health from bind alone.
        state.reachable = undefined;
        state.healthError = undefined;
      } catch (cause) {
        state.listening = false;
        state.address = undefined;
        state.reachable = false;
        state.error = errorText(cause);
        // @effect-diagnostics-next-line globalDate:off - renders the injected clock.
        state.lastFailureAt = new Date(now()).toISOString();
        state.lastFailureKind =
          errorText(cause).toLowerCase().includes("eaddrinuse") ||
          errorText(cause).toLowerCase().includes("address already in use")
            ? "portInUse"
            : "binding";
        state.lastFailureMessage = errorText(cause).slice(0, 300);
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
      state.reachable = false;
      return;
    }
    try {
      await unbind();
    } catch {
      // A failed close still leaves us not listening.
    }
    state.listening = false;
    state.address = undefined;
    state.reachable = false;
    state.healthError = undefined;
  };

  const checkHealth = async (): Promise<void> => {
    if (!state.enabled) return;
    // @effect-diagnostics-next-line globalDate:off - renders the injected clock.
    const checkedAt = new Date(now()).toISOString();
    state.healthCheckedAt = checkedAt;
    const expectedAddress = (deps.pickAddress ?? pickTailscaleAddress)();
    if (expectedAddress === undefined || !isTailscaleIpv4(expectedAddress)) {
      state.reachable = false;
      state.healthError =
        "No Tailscale (100.64.0.0/10) IPv4 address is available; refusing to bind a non-Tailscale address.";
      state.lastFailureAt = checkedAt;
      state.lastFailureKind = "notReached";
      state.lastFailureMessage = state.healthError;
      if (state.listening) await stop();
      return;
    }
    if (state.address !== undefined && state.address !== expectedAddress) {
      const previousAddress = state.address;
      state.addressChangedFrom = previousAddress;
      state.lastFailureAt = checkedAt;
      state.lastFailureKind = "addressChanged";
      state.lastFailureMessage = `Tailscale address changed from ${previousAddress} to ${expectedAddress}; rebinding.`;
      await stop();
      await start();
      return;
    }
    if (!state.listening) {
      await start();
      return;
    }
    const reachable = await (deps.probe ?? probeMuseHealth)(expectedAddress, state.port);
    state.reachable = reachable;
    if (reachable) {
      consecutiveProbeFailures = 0;
      state.healthError = undefined;
      return;
    }
    consecutiveProbeFailures += 1;
    state.healthError = `Self-check could not reach http://${expectedAddress}:${state.port}${MUSE_PATH_PREFIX}/health.`;
    state.lastFailureAt = checkedAt;
    state.lastFailureKind = "notReached";
    state.lastFailureMessage = state.healthError;
    if (consecutiveProbeFailures >= 2) {
      // Two failures in a row: treat the listener as dead and rebind it once.
      consecutiveProbeFailures = 0;
      await stop();
      await start();
      if (state.listening) {
        // @effect-diagnostics-next-line globalDate:off - renders the injected clock.
        state.recoveredAt = new Date(now()).toISOString();
      }
    }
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
    if (state.lastSuccessAt !== undefined) status.lastSuccessAt = state.lastSuccessAt;
    if (state.lastFailureAt !== undefined) status.lastFailureAt = state.lastFailureAt;
    if (state.lastFailureKind !== undefined) status.lastFailureKind = state.lastFailureKind;
    if (state.lastFailureMessage !== undefined)
      status.lastFailureMessage = state.lastFailureMessage;
    if (state.reachable !== undefined) status.reachable = state.reachable;
    if (state.healthCheckedAt !== undefined) status.healthCheckedAt = state.healthCheckedAt;
    if (state.healthError !== undefined) status.healthError = state.healthError;
    if (state.recoveredAt !== undefined) status.recoveredAt = state.recoveredAt;
    if (state.addressChangedFrom !== undefined)
      status.addressChangedFrom = state.addressChangedFrom;
    if (state.portChangedFrom !== undefined) status.portChangedFrom = state.portChangedFrom;
    if (state.error !== undefined) status.error = state.error;
    return status;
  };

  const applyConfigure = async (input: MuseConfigureInput): Promise<MuseControllerStatus> => {
    try {
      if (input.port !== undefined) {
        const nextPort = clampMusePort(input.port);
        if (nextPort !== state.port) state.portChangedFrom = state.port;
        state.port = nextPort;
      }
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
      if (latest.port !== state.port) state.portChangedFrom = state.port;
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
      state.reachable = false;
      state.error = errorText(cause);
      // @effect-diagnostics-next-line globalDate:off - renders the injected clock.
      state.lastFailureAt = new Date(now()).toISOString();
      state.lastFailureKind = "binding";
      state.lastFailureMessage = errorText(cause).slice(0, 300);
    });
  }

  const selfCheckIntervalMs = deps.selfCheckIntervalMs ?? 15_000;
  if (selfCheckIntervalMs > 0) {
    // @effect-diagnostics-next-line globalTimers:off - periodic self-check of the controller listener.
    selfCheckTimer = setInterval(() => {
      void checkHealth();
    }, selfCheckIntervalMs);
    selfCheckTimer.unref?.();
  }

  return {
    status: () => Effect.sync(buildStatus),
    configure: (input) => Effect.promise(() => applyConfigure(input)),
    reload: () => Effect.promise(applyReload),
    activity: (input) => Effect.promise(() => deps.gateway.listActivity(input)),
    checkHealth,
    shutdown: async () => {
      if (selfCheckTimer !== null) {
        clearInterval(selfCheckTimer);
        selfCheckTimer = null;
      }
      await stop();
    },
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
    readonly lastCallAt?: string;
    readonly lastSuccessAt?: string;
    readonly lastFailureAt?: string;
    readonly lastFailureKind?: MuseControllerFailureKind;
    readonly reachable?: boolean;
    readonly healthCheckedAt?: string;
    readonly recoveredAt?: string;
  };
  readonly now: () => number;
  readonly seenNonces: Map<string, number>;
  readonly idempotency: Map<string, string>;
  readonly audit: (line: Record<string, unknown>) => Promise<void>;
  /** Reserves a rate-limit slot and records that a request arrived, before its body is read. */
  readonly beginCall: (nowMs: number) => boolean;
  /** Records the final outcome of a signed request, without its body or credentials. */
  readonly finishCall: (input: { readonly status: number; readonly body: unknown }) => void;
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
          deps.finishCall({
            status: 429,
            body: jsonError(
              "rateLimited",
              "Too many Muse controller requests; retry after a minute.",
            ),
          });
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
          museMaxBodyBytes(path),
          deps.bodyReadTimeoutMs ?? MUSE_BODY_READ_TIMEOUT_MS,
        );
        if (!body.ok) {
          respondJson(response, body.status, jsonError(body.code, body.message));
          deps.finishCall({ status: body.status, body: jsonError(body.code, body.message) });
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
        deps.finishCall({ status: result.status, body: result.body });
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
        deps.finishCall({
          status: 500,
          body: jsonError("requestFailed", "The Muse controller request failed."),
        });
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
    const desktopAppUpdate = yield* DesktopAppUpdate.DesktopAppUpdate;
    const launches = yield* ThreadLaunchService.ThreadLaunchService;
    const threads = yield* ThreadManagementService.ThreadManagementService;
    const idAllocator = yield* IdAllocatorV2;
    const fileSystem = yield* FileSystem.FileSystem;
    const documentText = yield* DocumentText.DocumentText;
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
      listAllThreads: () =>
        threads
          .listAllThreads()
          .pipe(
            Effect.mapError(
              (cause) => new MuseGatewayError("capabilitiesFailed", errorText(cause)),
            ),
          ),
      readRecentStoredEvents: (limit) =>
        threads
          .readRecentStoredEvents(limit)
          .pipe(
            Effect.mapError(
              (cause) => new MuseGatewayError("capabilitiesFailed", errorText(cause)),
            ),
          ),
      launch: Effect.fn("MuseGateway.launch")(function* (input: ThreadLaunchInput) {
        const hasPendingAttachments =
          input.initialMessage?.attachments.some(AttachmentClaims.attachmentIsPendingUpload) ??
          false;
        if (!hasPendingAttachments) {
          return yield* launches
            .launch(input)
            .pipe(
              Effect.mapError((cause) =>
                cause instanceof MuseGatewayError
                  ? cause
                  : new MuseGatewayError("launchFailed", errorText(cause), undefined, 502),
              ),
            );
        }
        const threadId =
          input.threadId ??
          (yield* idAllocator.allocate
            .thread({ projectId: input.projectId })
            .pipe(
              Effect.mapError(
                (cause) => new MuseGatewayError("launchFailed", errorText(cause), undefined, 502),
              ),
            ));
        const claimed = yield* AttachmentClaims.claimPendingAttachments({
          threadId,
          attachments: input.initialMessage?.attachments ?? [],
        }).pipe(
          Effect.provideService(ServerConfig.ServerConfig, config),
          Effect.provideService(FileSystem.FileSystem, fileSystem),
          Effect.provideService(DocumentText.DocumentText, documentText),
          Effect.mapError(
            (cause) => new MuseGatewayError("launchFailed", errorText(cause), undefined, 502),
          ),
        );
        return yield* launches
          .launch({
            ...input,
            threadId,
            ...(input.initialMessage === undefined
              ? {}
              : {
                  initialMessage: {
                    ...input.initialMessage,
                    attachments: claimed.attachments,
                  },
                }),
          })
          .pipe(
            Effect.tapError(() =>
              AttachmentClaims.releaseClaimedAttachments(claimed.claimedPaths).pipe(
                Effect.provideService(FileSystem.FileSystem, fileSystem),
              ),
            ),
            Effect.mapError((cause) =>
              cause instanceof MuseGatewayError
                ? cause
                : new MuseGatewayError("launchFailed", errorText(cause), undefined, 502),
            ),
          );
      }),
      getThreadProjection: (threadId) =>
        threads
          .getThreadProjection(threadId)
          .pipe(
            Effect.mapError(
              (cause) => new MuseGatewayError("readFailed", errorText(cause), undefined, 502),
            ),
          ),
      dispatch: Effect.fn("MuseGateway.dispatch")(function* (command: OrchestrationV2Command) {
        if (
          command.type !== "message.dispatch" ||
          !command.attachments.some(AttachmentClaims.attachmentIsPendingUpload)
        ) {
          return yield* threads.dispatch(command).pipe(
            Effect.mapError((cause) =>
              cause instanceof MuseGatewayError
                ? cause
                : new MuseGatewayError("sendFailed", errorText(cause), undefined, 502),
            ),
            Effect.asVoid,
          );
        }
        const claimed = yield* AttachmentClaims.claimPendingAttachments({
          threadId: command.threadId,
          attachments: command.attachments,
        }).pipe(
          Effect.provideService(ServerConfig.ServerConfig, config),
          Effect.provideService(FileSystem.FileSystem, fileSystem),
          Effect.provideService(DocumentText.DocumentText, documentText),
          Effect.mapError(
            (cause) => new MuseGatewayError("sendFailed", errorText(cause), undefined, 502),
          ),
        );
        return yield* threads.dispatch({ ...command, attachments: claimed.attachments }).pipe(
          Effect.tapError(() =>
            AttachmentClaims.releaseClaimedAttachments(claimed.claimedPaths).pipe(
              Effect.provideService(FileSystem.FileSystem, fileSystem),
            ),
          ),
          Effect.mapError((cause) =>
            cause instanceof MuseGatewayError
              ? cause
              : new MuseGatewayError("sendFailed", errorText(cause), undefined, 502),
          ),
          Effect.asVoid,
        );
      }),
      interrupt: (input) =>
        threads.interruptThread(input).pipe(
          Effect.mapError(
            (cause) => new MuseGatewayError("interruptFailed", errorText(cause), undefined, 502),
          ),
          Effect.asVoid,
        ),
      getUpdateStatus: () =>
        desktopAppUpdate.status().pipe(
          Effect.map((snapshot) =>
            mapMuseUpdateStatus({
              available: snapshot.available,
              state: snapshot.state,
              fallbackVersion: packageJson.version,
            }),
          ),
        ),
      restartUpdate: () =>
        desktopAppUpdate.restart().pipe(
          Effect.map((result) => ({ accepted: result.accepted })),
          Effect.mapError(
            (cause) =>
              new MuseGatewayError(
                "updateRestartFailed",
                errorText(cause),
                "Check update-status and try again when a new version is available.",
                409,
              ),
          ),
        ),
      storeAttachment: Effect.fn("MuseGateway.storeAttachment")(function* (
        file: MuseAttachmentUploadFile,
      ) {
        const attachmentId = createPendingAttachmentId(
          file.type === "file" ? attachmentFileExtension(file.name) : undefined,
        );
        const attachment: ChatAttachment = {
          type: file.type,
          id: ChatAttachmentId.make(attachmentId),
          name: file.name,
          mimeType: file.mimeType,
          sizeBytes: file.bytes.byteLength,
        };
        const path = resolveAttachmentPath({
          attachmentsDir: config.attachmentsDir,
          attachment,
        });
        if (path === null) {
          return yield* Effect.fail(
            new MuseGatewayError(
              "attachmentStoreFailed",
              "Could not resolve a path for the uploaded attachment.",
              undefined,
              500,
            ),
          );
        }
        yield* fileSystem
          .makeDirectory(NodePath.dirname(path), { recursive: true })
          .pipe(
            Effect.mapError(
              (cause) =>
                new MuseGatewayError("attachmentStoreFailed", errorText(cause), undefined, 502),
            ),
          );
        yield* fileSystem
          .writeFile(path, file.bytes)
          .pipe(
            Effect.mapError(
              (cause) =>
                new MuseGatewayError("attachmentStoreFailed", errorText(cause), undefined, 502),
            ),
          );
        return attachment;
      }),
      discardAttachment: (attachmentId) =>
        deletePendingAttachment(attachmentId).pipe(
          Effect.provideService(ServerConfig.ServerConfig, config),
          Effect.provideService(FileSystem.FileSystem, fileSystem),
          Effect.mapError(
            (cause) =>
              new MuseGatewayError("attachmentStoreFailed", errorText(cause), undefined, 502),
          ),
        ),
    });
    const runtime = makeMuseControllerCore({ stateDir: config.stateDir, gateway });
    yield* Effect.addFinalizer(() => Effect.promise(() => runtime.shutdown()).pipe(Effect.ignore));
    return MuseController.of(runtime);
  }),
).pipe(Layer.provide(IdAllocatorLayer));

/** A status shaped like "disabled" for callers that read Muse before the layer is built. */
export const unavailableService: MuseControllerService = {
  status: () => Effect.succeed(defaultMuseStatus()),
  configure: () => Effect.succeed(defaultMuseStatus()),
  reload: () => Effect.succeed(defaultMuseStatus()),
  activity: () => Effect.succeed({ entries: [] }),
};
