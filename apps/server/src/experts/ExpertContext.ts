// @effect-diagnostics nodeBuiltinImport:off -- Expert skill loading reads SKILL.md from the local skill library.
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import {
  composeExpertContext,
  composeExpertSkillsPrompt,
  ExpertSelectionConflictError,
} from "@t3tools/contracts";

import { ServerConfig } from "../config.ts";
import { createExpertService } from "./ExpertService.ts";
import { createSkillLibraryService } from "../skills/SkillLibraryService.ts";

/**
 * Shared expert developer-context loader used by every provider adapter: reads the task's
 * selection through ExpertService, composes role instructions with the single contracts
 * implementation, and raises the shared conflict error before any model request.
 */
export const loadExpertDeveloperContext = Effect.fn("ExpertContext.loadDeveloperContext")(
  function* (taskId: string) {
    const configOption = yield* Effect.serviceOption(ServerConfig);
    if (Option.isNone(configOption)) return undefined;
    const service = createExpertService(configOption.value.baseDir);
    const selection = yield* Effect.promise(() => service.getTaskSelection(taskId));
    if (!selection) return undefined;
    const view = yield* Effect.promise(() => service.catalog());
    const composed = composeExpertContext({ selection, experts: view.experts, teams: view.teams });
    if (composed.conflicts.length > 0) {
      const names = composed.memberIds.flatMap((id) => {
        const expert = view.experts.find((candidate) => candidate.id === id);
        return expert ? [expert.name] : [];
      });
      yield* Effect.logWarning("expert.team conflict; blocking this turn", {
        conflicts: composed.conflicts,
      });
      return yield* new ExpertSelectionConflictError({
        message: "所选专家存在冲突，请调整专家选择后再发送。",
        conflicts: [...composed.conflicts],
        expertNames: [...new Set(names)],
      });
    }
    const loadedSkills = yield* Effect.promise(async () => {
      const refs = composed.memberIds.flatMap((id) => {
        const expert = view.experts.find((candidate) => candidate.id === id);
        return expert?.skillRefs ?? [];
      });
      const unique = Array.from(new Set(refs));
      const loaded: Array<{ name: string; instructions: string }> = [];
      const failures: Array<{ ref: string; reason: string }> = [];
      if (unique.length === 0) return { loaded, failures };
      const library = createSkillLibraryService(configOption.value.baseDir);
      const catalog = await library.list();
      for (const ref of unique) {
        const record = catalog.records.find(
          (candidate) => candidate.id === ref || candidate.name === ref,
        );
        if (!record) {
          failures.push({ ref, reason: "not in library" });
          continue;
        }
        try {
          const text = await NodeFSP.readFile(
            NodePath.join(configOption.value.baseDir, record.libraryPath, "SKILL.md"),
            "utf8",
          );
          loaded.push({ name: record.name, instructions: text });
        } catch (cause) {
          failures.push({
            ref,
            reason: cause instanceof Error ? cause.message : String(cause),
          });
        }
      }
      return { loaded, failures };
    });
    for (const failure of loadedSkills.failures) {
      yield* Effect.logWarning("expert skill unavailable", failure);
    }
    const developerPrompt = composeExpertSkillsPrompt(
      composed.developerPrompt,
      loadedSkills.loaded,
    );
    if (developerPrompt === "") return undefined;
    return {
      expert_instructions: { kind: "application" as const, value: developerPrompt },
    };
  },
);
