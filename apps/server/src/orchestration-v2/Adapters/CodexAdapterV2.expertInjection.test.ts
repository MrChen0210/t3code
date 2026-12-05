import * as NodeOS from "node:os";
// @effect-diagnostics-next-line nodeBuiltinImport:off - test temp path.
import * as NodePath from "node:path";
// @effect-diagnostics-next-line nodeBuiltinImport:off - test isolated file.
import * as NodeFSP from "node:fs/promises";

import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type { ExpertTeam } from "@t3tools/contracts";
import { ExpertSelectionConflictError } from "@t3tools/contracts";

import { ServerConfig } from "../../config.ts";
import {
  builtinExperts,
  createExpertService,
  expertStoreFilePath,
} from "../../experts/ExpertService.ts";
import { createFileExpertStore } from "../../experts/expertStore.ts";
import { loadCodexExpertContext } from "./CodexAdapterV2.ts";

const tempBaseDir = () =>
  Effect.promise(() => NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-expert-p3b2b-")));

const runLoad = (baseDir: string, taskId: string) =>
  loadCodexExpertContext(taskId).pipe(Effect.provideService(ServerConfig, { baseDir } as never));

const teamRecord = (memberIds: readonly string[]): ExpertTeam => ({
  id: "team.1",
  name: "交付小组",
  description: "实现 + 审查",
  memberIds,
  source: "custom",
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

describe("Codex expert injection (loadCodexExpertContext)", () => {
  it.effect("injects nothing when the task has no expert selection", () =>
    Effect.gen(function* () {
      const dir = yield* tempBaseDir();
      const context = yield* runLoad(dir, "task-none");
      assert.isUndefined(context);
    }),
  );

  it.effect("injects a single expert's role instructions as a developer context entry", () =>
    Effect.gen(function* () {
      const dir = yield* tempBaseDir();
      yield* Effect.promise(() =>
        createExpertService(dir).setTaskSelection("task-1", { expertId: "builtin.code-review" }),
      );
      const context = yield* runLoad(dir, "task-1");
      assert.strictEqual(context?.expert_instructions.kind, "application");
      assert.include(context?.expert_instructions.value ?? "", "代码审查专家");
      // Only an expert entry is added; the user's model is not part of this context.
      assert.deepStrictEqual(Object.keys(context ?? {}), ["expert_instructions"]);
    }),
  );

  it.effect("keeps a team's members in order", () =>
    Effect.gen(function* () {
      const dir = yield* tempBaseDir();
      const store = createFileExpertStore({
        filePath: expertStoreFilePath(dir),
        builtins: builtinExperts(),
      });
      yield* Effect.promise(() => store.load());
      yield* Effect.promise(() =>
        store.upsertTeam(teamRecord(["builtin.fullstack", "builtin.code-review"])),
      );
      yield* Effect.promise(() =>
        createExpertService(dir).setTaskSelection("task-team", { teamId: "team.1" }),
      );
      const value = (yield* runLoad(dir, "task-team"))?.expert_instructions.value ?? "";
      assert.isAtLeast(value.indexOf("全栈开发专家"), 0);
      assert.isBelow(value.indexOf("全栈开发专家"), value.indexOf("代码审查专家"));
    }),
  );

  it.effect("blocks a conflicting team with a structured Chinese error", () =>
    Effect.gen(function* () {
      const dir = yield* tempBaseDir();
      const store = createFileExpertStore({
        filePath: expertStoreFilePath(dir),
        builtins: builtinExperts(),
      });
      yield* Effect.promise(() => store.load());
      // fullstack and web-deploy both own the "implementation" exclusive scope.
      yield* Effect.promise(() =>
        store.upsertTeam(teamRecord(["builtin.fullstack", "builtin.web-deploy"])),
      );
      yield* Effect.promise(() =>
        createExpertService(dir).setTaskSelection("task-conflict", { teamId: "team.1" }),
      );

      const error = yield* Effect.flip(runLoad(dir, "task-conflict"));
      assert.instanceOf(error, ExpertSelectionConflictError);
      assert.include(error.message, "所选专家存在冲突");
      assert.include(error.message, "调整专家选择");
      assert.isAbove(error.conflicts.length, 0);
      assert.isAbove(error.expertNames.length, 0);
    }),
  );

  it.effect("resumes after the conflict is removed or the selection is cleared", () =>
    Effect.gen(function* () {
      const dir = yield* tempBaseDir();
      const store = createFileExpertStore({
        filePath: expertStoreFilePath(dir),
        builtins: builtinExperts(),
      });
      yield* Effect.promise(() => store.load());
      yield* Effect.promise(() =>
        store.upsertTeam(teamRecord(["builtin.fullstack", "builtin.web-deploy"])),
      );
      yield* Effect.promise(() =>
        createExpertService(dir).setTaskSelection("task-3", { teamId: "team.1" }),
      );
      yield* Effect.flip(runLoad(dir, "task-3"));

      // Fix the team: only one implementation owner remains. Re-load the file so the
      // task selection written by ExpertService is preserved.
      const repairStore = createFileExpertStore({
        filePath: expertStoreFilePath(dir),
        builtins: builtinExperts(),
      });
      yield* Effect.promise(() => repairStore.load());
      yield* Effect.promise(() =>
        repairStore.upsertTeam(teamRecord(["builtin.fullstack", "builtin.code-review"])),
      );
      const recovered = yield* runLoad(dir, "task-3");
      assert.include(recovered?.expert_instructions.value ?? "", "全栈开发专家");

      // Clearing also restores the no-expert behavior.
      yield* Effect.promise(() => createExpertService(dir).clearTaskSelection("task-3"));
      assert.isUndefined(yield* runLoad(dir, "task-3"));
    }),
  );

  it.effect("only affects later turns: clearing the selection stops injection", () =>
    Effect.gen(function* () {
      const dir = yield* tempBaseDir();
      const service = createExpertService(dir);
      yield* Effect.promise(() =>
        service.setTaskSelection("task-2", { expertId: "builtin.literature" }),
      );
      const first = yield* runLoad(dir, "task-2");
      assert.include(first?.expert_instructions.value ?? "", "文献调研专家");

      yield* Effect.promise(() => service.clearTaskSelection("task-2"));
      assert.isUndefined(yield* runLoad(dir, "task-2"));
      // The earlier result object is unaffected (history not rewritten).
      assert.include(first?.expert_instructions.value ?? "", "文献调研专家");
    }),
  );

  it.effect("falls back to no injection when the store is corrupt", () =>
    Effect.gen(function* () {
      const dir = yield* tempBaseDir();
      yield* Effect.promise(() => NodeFSP.writeFile(expertStoreFilePath(dir), "{ broken", "utf8"));
      assert.isUndefined(yield* runLoad(dir, "task-corrupt"));
    }),
  );
});
