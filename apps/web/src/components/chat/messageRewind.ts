import type { MessageId, OrchestrationV2ThreadProjection } from "@t3tools/contracts";
import type { ThreadCheckpointSummary } from "@t3tools/client-runtime/state/thread-checkpoints";
import type { ChatMessage } from "../../types";

export interface MessageRewindPreview {
  readonly messageId: MessageId;
  readonly targetRunOrdinal: number;
  readonly providerTargetOrdinal: number;
  readonly headRunOrdinal: number;
  readonly removedMessageCount: number;
  readonly removedRunCount: number;
  readonly disabledReason: string | null;
  readonly fileRestore: "files" | "repositories" | null;
  /** Human-readable file/product impact for the confirmation dialog. */
  readonly fileSummary: string;
  readonly fileChanges: ReadonlyArray<string>;
  readonly fileRepositories: ReadonlyArray<string>;
  readonly fileCheckpointAt: string | null;
  readonly hasFileImpact: boolean;
}

export function isMessageRewindEligible(
  message: Pick<ChatMessage, "role" | "inputIntent">,
): boolean {
  return (
    message.role === "user" &&
    (message.inputIntent === undefined ||
      message.inputIntent === "turn_start" ||
      message.inputIntent === "queued_turn")
  );
}

export function deriveMessageRewindPreview(input: {
  readonly message: Pick<ChatMessage, "id" | "role" | "runId" | "inputIntent">;
  readonly messages: ReadonlyArray<Pick<ChatMessage, "id" | "role" | "runId">>;
  readonly projection: Partial<
    Pick<
      OrchestrationV2ThreadProjection,
      "runs" | "checkpoints" | "checkpointScopes" | "providerTurns"
    >
  > | null;
  readonly turnDiffSummaries: ReadonlyArray<ThreadCheckpointSummary>;
  readonly supportsConversationRollback: boolean;
  readonly isBusy: boolean;
  readonly canOperate: boolean;
}): MessageRewindPreview {
  const projection = input.projection;
  const runs = projection?.runs ?? [];
  const checkpoints = projection?.checkpoints ?? [];
  const checkpointScopes = projection?.checkpointScopes ?? [];
  const targetRun =
    runs.find((run) => run.userMessageId === input.message.id) ??
    (input.message.runId === null ? undefined : runs.find((run) => run.id === input.message.runId));
  const cutOrdinal = targetRun?.ordinal ?? 0;
  const headRunOrdinal = runs.reduce((latest, run) => Math.max(latest, run.ordinal), 0);
  const providerTargetOrdinal = (projection?.providerTurns ?? [])
    .filter((turn) => turn.ordinal < cutOrdinal)
    .reduce((latest, turn) => Math.max(latest, turn.ordinal), 0);
  const ordinalByRunId = new Map(runs.map((run) => [run.id, run.ordinal]));
  const removedMessages = input.messages.filter((message) => {
    if (message.runId === null) return false;
    const ordinal = ordinalByRunId.get(message.runId);
    return ordinal !== undefined && ordinal >= cutOrdinal && cutOrdinal > 0;
  });
  const removedRuns = runs.filter((run) => run.ordinal >= cutOrdinal && cutOrdinal > 0);

  let disabledReason: string | null = null;
  if (!input.canOperate) disabledReason = "当前窗口为只读，不能回退或编辑消息。";
  else if (!input.supportsConversationRollback)
    disabledReason = "当前模型通道不支持原地回退，请改用新开窗口。";
  else if (input.isBusy) disabledReason = "当前窗口正在运行或排队，请先中断并确认结束后再回退。";
  else if (targetRun === undefined) disabledReason = "找不到这条消息对应的运行记录，无法回退。";
  else if (targetRun.status === "rolled_back") disabledReason = "这条消息已经被回退。";
  else if (targetRun.status === "queued")
    disabledReason = "排队中的消息请使用队列编辑/删除，不要当作历史消息回退。";
  else if (!isMessageRewindEligible(input.message))
    disabledReason = "这条消息位于同一轮运行的 steer 中，无法精确截断；请使用队列编辑。";

  const repositoryScopeIds = new Set(
    checkpointScopes
      .filter((scope) => typeof scope.repositoryPath === "string")
      .map((scope) => scope.id),
  );
  const fileCheckpoint =
    checkpoints
      .filter(
        (checkpoint) =>
          (checkpoint.appRunOrdinal ?? 0) < cutOrdinal &&
          !repositoryScopeIds.has(checkpoint.scopeId) &&
          checkpoint.status !== "stale",
      )
      .toSorted((left, right) => (right.appRunOrdinal ?? 0) - (left.appRunOrdinal ?? 0))[0] ??
    undefined;

  const removedSummaries = input.turnDiffSummaries.filter(
    (summary) => (ordinalByRunId.get(summary.runId) ?? 0) >= cutOrdinal,
  );
  const fileChanges = [
    ...new Set(
      removedSummaries.flatMap((summary) =>
        summary.files.map((file) => (file.kind === "deleted" ? `${file.path}（删除）` : file.path)),
      ),
    ),
  ];
  const fileRepositories = [
    ...new Set(
      removedSummaries.flatMap((summary) =>
        (summary.repositories ?? []).map((repository) => repository.name),
      ),
    ),
  ];

  let fileRestore: "files" | "repositories" | null = null;
  let fileSummary = "当前对话无产物版本，回退将仅回退对话内容。";
  if (fileCheckpoint?.status === "ready") {
    fileRestore = "files";
    fileSummary =
      fileChanges.length > 0
        ? `将回退到 ${(fileCheckpoint.appRunOrdinal ?? 0) === 0 ? "对话开始前" : `第 ${fileCheckpoint.appRunOrdinal ?? 0} 轮后`} 的文件版本；受覆盖文件：${fileChanges.join("、")}。`
        : `将回退到 ${(fileCheckpoint.appRunOrdinal ?? 0) === 0 ? "对话开始前" : `第 ${fileCheckpoint.appRunOrdinal ?? 0} 轮后`} 的文件版本；未检测到后续轮次产生的文件改动。`;
  } else if (fileCheckpoint?.status === "missing" && fileRepositories.length > 0) {
    fileRestore = "repositories";
    fileSummary = `历史文件版本缺失：${fileRepositories.join("、")} 的仓库快照不可用，相关文件保持当前版本；可回退的仅有仍然存在的仓库快照。`;
  } else if (fileCheckpoint?.status === "missing" || fileCheckpoint?.status === "error") {
    fileSummary = "历史文件版本缺失或采集失败，相关文件保持当前版本，不会回退或删除。";
  } else if (fileChanges.length > 0 || fileRepositories.length > 0) {
    fileSummary = `检测到后续轮次改动：${[...fileChanges, ...fileRepositories].join("、")}；但没有可核对的历史版本，文件保持当前版本。`;
  }

  return {
    messageId: input.message.id,
    targetRunOrdinal: cutOrdinal,
    providerTargetOrdinal,
    headRunOrdinal,
    removedMessageCount: removedMessages.length,
    removedRunCount: removedRuns.length,
    disabledReason,
    fileRestore,
    fileSummary,
    fileChanges,
    fileRepositories,
    fileCheckpointAt: fileCheckpoint === undefined ? null : String(fileCheckpoint.capturedAt),
    hasFileImpact: fileChanges.length > 0 || fileRepositories.length > 0,
  };
}
