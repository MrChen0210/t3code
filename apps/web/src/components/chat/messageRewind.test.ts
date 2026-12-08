import { MessageId, RunId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { deriveMessageRewindPreview } from "./messageRewind";
import type { ChatMessage } from "../../types";
import type { ThreadCheckpointSummary } from "@t3tools/client-runtime/state/thread-checkpoints";

const threadId = ThreadId.make("thread-1");
const run1 = RunId.make("run-1");
const run2 = RunId.make("run-2");
const message = (
  id: string,
  runId: RunId | null,
  inputIntent?: ChatMessage["inputIntent"],
): ChatMessage => ({
  id: MessageId.make(id),
  role: "user",
  text: id,
  runId,
  streaming: false,
  createdAt: "2026-12-08T00:00:00.000Z",
  updatedAt: "2026-12-08T00:00:00.000Z",
  ...(inputIntent === undefined ? {} : { inputIntent }),
});
const summary = (
  runId: RunId,
  files: string[],
  repositories: string[] = [],
): ThreadCheckpointSummary => ({
  runId,
  checkpointTurnCount: runId === run1 ? 1 : 2,
  checkpointRef: `checkpoint:${runId}` as never,
  status: "ready",
  files: files.map((path) => ({ path, kind: "modified", additions: 1, deletions: 0 })),
  ...(repositories.length === 0
    ? {}
    : { repositories: repositories.map((name) => ({ name })) as never }),
  assistantMessageId: null,
  completedAt: "2026-12-08T00:00:00.000Z",
});
const projection = (checkpointStatus: "ready" | "missing" | "error" | "stale", appRunOrdinal = 1) =>
  ({
    thread: { id: threadId },
    runs: [
      { id: run1, userMessageId: MessageId.make("m1"), ordinal: 1, status: "completed" },
      { id: run2, userMessageId: MessageId.make("m2"), ordinal: 2, status: "failed" },
    ],
    checkpoints: [
      {
        id: "checkpoint-1",
        threadId,
        scopeId: "scope-1",
        runId: run1,
        nodeId: "node-1",
        parentCheckpointId: null,
        ordinalWithinScope: appRunOrdinal,
        appRunOrdinal,
        ref: "checkpoint-ref",
        status: checkpointStatus,
        files: [],
        capturedAt: "2026-12-08T00:00:00.000Z",
      },
    ],
    checkpointScopes: [
      {
        id: "scope-1",
        threadId,
        runId: null,
        nodeId: "node-1",
        parentScopeId: null,
        providerThreadId: null,
        kind: "manual",
        ordinalWithinParent: 0,
        advancesAppRunCount: true,
        cwd: "/repo",
        createdAt: "2026-12-08T00:00:00.000Z",
      } as never,
    ],
    providerTurns: [],
  }) as never;
const base = {
  messages: [message("m1", run1, "turn_start"), message("m2", run2, "turn_start")],
  supportsConversationRollback: true,
  isBusy: false,
  canOperate: true,
};

describe("deriveMessageRewindPreview", () => {
  it("lists a ready checkpoint's covered files", () => {
    const preview = deriveMessageRewindPreview({
      ...base,
      message: base.messages[1]!,
      projection: projection("ready"),
      turnDiffSummaries: [summary(run2, ["src/a.ts", "src/b.ts"])],
    });
    expect(preview).toMatchObject({
      targetRunOrdinal: 2,
      removedRunCount: 1,
      fileRestore: "files",
      hasFileImpact: true,
      disabledReason: null,
    });
    expect(preview.fileChanges).toEqual(["src/a.ts", "src/b.ts"]);
  });

  it("says plainly when there is no product version and only conversation is rewound", () => {
    const preview = deriveMessageRewindPreview({
      ...base,
      message: base.messages[0]!,
      projection: {
        ...(projection("ready") as unknown as Record<string, unknown>),
        checkpoints: [],
      } as never,
      turnDiffSummaries: [],
    });
    expect(preview.fileRestore).toBeNull();
    expect(preview.fileSummary).toBe("当前对话无产物版本，回退将仅回退对话内容。");
  });

  it("states that missing history keeps current files instead of hiding the option", () => {
    const preview = deriveMessageRewindPreview({
      ...base,
      message: base.messages[1]!,
      projection: projection("missing"),
      turnDiffSummaries: [summary(run2, ["src/a.ts"])],
    });
    expect(preview.fileRestore).toBeNull();
    expect(preview.fileSummary).toContain("历史文件版本缺失");
    expect(preview.fileSummary).toContain("保持当前");
  });

  it("marks a deleted file and reports the head run ordinal", () => {
    const preview = deriveMessageRewindPreview({
      ...base,
      message: base.messages[1]!,
      projection: projection("ready"),
      turnDiffSummaries: [
        {
          ...summary(run2, ["old.ts"]),
          files: [{ path: "old.ts", kind: "deleted", additions: 0, deletions: 12 }],
        },
      ],
    });
    expect(preview.headRunOrdinal).toBe(2);
    expect(preview.fileChanges).toEqual(["old.ts（删除）"]);
    expect(preview.fileSummary).toContain("old.ts（删除）");
  });

  it("disables providers without conversation rollback", () => {
    expect(
      deriveMessageRewindPreview({
        ...base,
        message: base.messages[1]!,
        projection: projection("ready"),
        turnDiffSummaries: [],
        supportsConversationRollback: false,
      }).disabledReason,
    ).toContain("不支持原地回退");
  });

  it("disables a busy thread and an in-run steer", () => {
    expect(
      deriveMessageRewindPreview({
        ...base,
        message: base.messages[1]!,
        projection: projection("ready"),
        turnDiffSummaries: [],
        isBusy: true,
      }).disabledReason,
    ).toContain("请先中断");
    expect(
      deriveMessageRewindPreview({
        ...base,
        message: message("steer", run2, "steer"),
        projection: projection("ready"),
        turnDiffSummaries: [],
      }).disabledReason,
    ).toContain("steer");
  });
});
