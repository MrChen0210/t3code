import type { CommandId, EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import type { ThreadCheckpointSummary } from "@t3tools/client-runtime/state/thread-checkpoints";
import type { EnvironmentThreadShell, ThreadStructure } from "@t3tools/client-runtime/state/shell";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { msg } from "gt-react";
import { m } from "~/i18n/messages";
import { useState } from "react";
import { randomUUID } from "~/lib/utils";
import { newMessageId } from "../../lib/utils";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { threadEnvironment } from "../../state/threads";
import { waitForRevertedMessage } from "../ChatView.logic";
import { toastManager } from "../ui/toast";
import type { ChatMessage } from "../../types";
import { deriveMessageRewindPreview, type MessageRewindPreview } from "./messageRewind";

export interface MessageRewindDialogState {
  readonly kind: "revert" | "edit";
  readonly message: ChatMessage;
  readonly text?: string | undefined;
  readonly preview: MessageRewindPreview;
}

export interface MessageEditRetryDraft {
  readonly message: ChatMessage;
  readonly text: string;
  readonly error: string;
}

interface MessageRewriteInput {
  readonly environmentId: EnvironmentId;
  readonly routeThreadRef: ScopedThreadRef;
  readonly activeThread: EnvironmentThreadShell | undefined;
  readonly projection: ThreadStructure | null;
  readonly messages: ReadonlyArray<ChatMessage>;
  readonly turnDiffSummaries: ReadonlyArray<ThreadCheckpointSummary>;
  readonly isSendBusy: boolean;
  readonly isRevertingCheckpoint: boolean;
  readonly supportsConversationRollback: boolean;
  readonly canOperateThread: boolean;
  readonly setThreadError: (threadId: EnvironmentThreadShell["id"], error: string | null) => void;
}

export function useMessageRewrite(input: MessageRewriteInput) {
  const [dialog, setDialog] = useState<MessageRewindDialogState | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [retryDraft, setRetryDraft] = useState<MessageEditRetryDraft | null>(null);
  const revertThreadCheckpoint = useOrchestrationCommand(threadEnvironment.revertCheckpoint, {
    reportFailure: false,
  });
  const startThreadTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });

  const previewFor = (message: ChatMessage) =>
    deriveMessageRewindPreview({
      message,
      messages: input.messages,
      projection: input.projection,
      turnDiffSummaries: input.turnDiffSummaries,
      supportsConversationRollback: input.supportsConversationRollback,
      isBusy: input.isSendBusy || input.isRevertingCheckpoint || isSubmitting,
      canOperate: input.canOperateThread,
    });

  const disabledReasonFor = (message: ChatMessage) =>
    previewFor(message).disabledReason ??
    (message.role !== "user" ? m(msg("只有用户消息可以回退或编辑。")) : null);

  const setError = (error: string | null) => {
    if (input.activeThread) input.setThreadError(input.activeThread.id, error);
  };

  const onRewindMessage = (message: ChatMessage) => {
    const preview = previewFor(message);
    if (preview.disabledReason !== null) {
      setError(preview.disabledReason);
      return;
    }
    setDialog({ kind: "revert", message, preview });
  };

  const onSubmitEditMessage = async (message: ChatMessage, text: string) => {
    const preview = previewFor(message);
    if (preview.disabledReason !== null) {
      setError(preview.disabledReason);
      return { ok: false as const, error: preview.disabledReason };
    }
    const trimmed = text.trim();
    if (trimmed.length === 0 && (message.attachments?.length ?? 0) === 0) {
      return { ok: false as const, error: m(msg("消息不能为空。")) };
    }
    if (preview.hasFileImpact) {
      setDialog({ kind: "edit", message, text, preview });
      return { ok: true as const };
    }
    return executeEdit(message, text, false, preview);
  };

  const executeRewind = async (
    message: ChatMessage,
    preview: MessageRewindPreview,
    restoreFiles: boolean,
  ) => {
    if (!input.activeThread) {
      return { ok: false as const, error: m(msg("当前没有可操作窗口。")) };
    }
    setError(null);
    setIsSubmitting(true);
    const commandId = `command:message-rewind:${randomUUID()}` as CommandId;
    try {
      const unrestored = await waitForRevertedMessage(
        input.routeThreadRef,
        Math.max(0, preview.targetRunOrdinal - 1),
        commandId,
        async () => {
          const result = await revertThreadCheckpoint({
            environmentId: input.environmentId,
            input: {
              commandId,
              threadId: input.activeThread!.id,
              messageId: message.id,
              expectedHeadRunOrdinal: preview.headRunOrdinal,
              restoreFiles,
            },
          });
          if (result._tag === "Failure") throw squashAtomCommandFailure(result);
        },
        preview.providerTargetOrdinal,
      );
      if (unrestored.length > 0) {
        toastManager.add({
          type: "warning",
          title: m(msg("部分仓库未回退")),
          description: `${m(msg("部分仓库缺少回退前的快照，保持当前版本："))}${unrestored.join("、")}`,
        });
      }
      return { ok: true as const };
    } catch (error) {
      const messageText = error instanceof Error ? error.message : String(error);
      setError(messageText);
      return { ok: false as const, error: messageText };
    } finally {
      setIsSubmitting(false);
    }
  };

  const executeEdit = async (
    message: ChatMessage,
    text: string,
    restoreFiles: boolean,
    preview: MessageRewindPreview,
  ) => {
    const rewind = await executeRewind(message, preview, restoreFiles);
    if (!rewind.ok) return rewind;
    return sendEditedMessage(message, text);
  };

  const sendEditedMessage = async (message: ChatMessage, text: string) => {
    if (!input.activeThread) return { ok: false as const, error: m(msg("当前没有可操作窗口。")) };
    const run = input.projection?.runs.find((candidate) => candidate.userMessageId === message.id);
    const attachments = (message.attachments ?? []).map((attachment) => {
      const {
        previewUrl: _previewUrl,
        downloadable: _downloadable,
        htmlRender: _htmlRender,
        ...stored
      } = attachment as typeof attachment & {
        readonly previewUrl?: string;
        readonly downloadable?: boolean;
        readonly htmlRender?: boolean;
      };
      return stored;
    });
    setIsSubmitting(true);
    try {
      const result = await startThreadTurn({
        environmentId: input.environmentId,
        input: {
          threadId: input.activeThread.id,
          message: {
            messageId: newMessageId(),
            role: "user",
            text,
            attachments,
            ...(message.context === undefined ? {} : { context: message.context }),
          },
          ...(run === undefined ? {} : { modelSelection: run.modelSelection }),
          runtimeMode: input.activeThread.runtimeMode,
          interactionMode: input.activeThread.interactionMode,
          dispatchMode: "start",
        },
      });
      if (result._tag === "Failure") {
        const error = squashAtomCommandFailure(result);
        const textError = error instanceof Error ? error.message : String(error);
        setRetryDraft({ message, text, error: textError });
        setError(textError);
        return { ok: false as const, error: textError, rewindSucceeded: true as const };
      }
      setRetryDraft(null);
      return { ok: true as const };
    } catch (error) {
      const textError = error instanceof Error ? error.message : String(error);
      setRetryDraft({ message, text, error: textError });
      setError(textError);
      return { ok: false as const, error: textError, rewindSucceeded: true as const };
    } finally {
      setIsSubmitting(false);
    }
  };

  const confirmDialog = async (choice: "cancel" | "keep" | "restore") => {
    const pending = dialog;
    if (pending === null || isSubmitting || choice === "cancel") {
      setDialog(null);
      return null;
    }
    const restoreFiles = choice === "restore";
    if (pending.kind === "revert") {
      setDialog(null);
      return executeRewind(pending.message, pending.preview, restoreFiles);
    }
    if (pending.text === undefined) {
      setDialog(null);
      return null;
    }
    setDialog(null);
    return executeEdit(pending.message, pending.text, restoreFiles, pending.preview);
  };

  const retryEdit = async () => {
    if (retryDraft === null) return;
    await sendEditedMessage(retryDraft.message, retryDraft.text);
  };

  const clearRetry = () => setRetryDraft(null);

  return {
    dialog,
    isSubmitting,
    retryDraft,
    disabledReasonFor,
    onRewindMessage,
    onSubmitEditMessage,
    confirmDialog,
    closeDialog: () => setDialog(null),
    retryEdit,
    clearRetry,
    previewFor,
  };
}
