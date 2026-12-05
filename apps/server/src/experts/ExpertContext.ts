import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { composeExpertContext, ExpertSelectionConflictError } from "@t3tools/contracts";

import { ServerConfig } from "../config.ts";
import { createExpertService } from "./ExpertService.ts";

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
    if (composed.developerPrompt === "") return undefined;
    return {
      expert_instructions: { kind: "application" as const, value: composed.developerPrompt },
    };
  },
);
