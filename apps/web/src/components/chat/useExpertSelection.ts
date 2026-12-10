import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { useComposerDraftStore, type DraftId } from "../../composerDraftStore";
import { useAtomCommand } from "../../state/use-atom-command";
import type {
  EnvironmentId,
  Expert,
  ExpertRecentEntry,
  ExpertSelection,
  ExpertTeam,
} from "@t3tools/contracts";

export interface ExpertCatalogData {
  readonly experts: ReadonlyArray<Expert>;
  readonly teams: ReadonlyArray<ExpertTeam>;
  readonly recent: ReadonlyArray<ExpertRecentEntry>;
}
import { AsyncResult } from "effect/reactivity";

import {
  expertCatalogQuery,
  expertClearTaskSelection,
  expertSetTaskSelection,
  expertTaskSelectionQuery,
} from "../../state/experts";

export function useExpertSelection(input: {
  readonly environmentId: EnvironmentId;
  readonly taskId: string | null;
  /** The draft whose local selection is edited before the first message is sent. */
  readonly draftId?: DraftId | null;
  readonly draftMode?: boolean | undefined;
}) {
  const draftMode = input.draftMode === true;
  const draftSelection = useComposerDraftStore((store) =>
    draftMode && input.draftId ? store.getDraftSession(input.draftId)?.expertSelection : undefined,
  );
  const taskId = input.taskId ?? "draft";
  const catalogAtom = expertCatalogQuery({ environmentId: input.environmentId, input: {} });
  const selectionAtom = expertTaskSelectionQuery({
    environmentId: input.environmentId,
    input: { taskId },
  });
  const catalogResult = useAtomValue(catalogAtom);
  const selectionResult = useAtomValue(selectionAtom);
  const refreshCatalog = useAtomRefresh(catalogAtom);
  const refreshSelection = useAtomRefresh(selectionAtom);
  const setSelectionCommand = useAtomCommand(expertSetTaskSelection, { reportFailure: false });
  const clearSelectionCommand = useAtomCommand(expertClearTaskSelection, {
    reportFailure: false,
  });

  const catalog = AsyncResult.getOrElse(catalogResult, () => null) as ExpertCatalogData | null;
  const serverSelection = AsyncResult.getOrElse(
    selectionResult,
    () => null,
  ) as ExpertSelection | null;
  const selection = draftMode ? (draftSelection ?? null) : serverSelection;
  const loading = catalogResult.waiting || (!draftMode && selectionResult.waiting);
  const error = catalogResult._tag === "Failure" ? "专家加载失败，请重试" : null;

  const refresh = () => {
    refreshCatalog();
    if (!draftMode) refreshSelection();
  };

  const select = async (next: ExpertSelection): Promise<boolean> => {
    if (draftMode) {
      if (!input.draftId) return false;
      useComposerDraftStore.getState().setDraftThreadContext(input.draftId, {
        expertSelection: next,
      });
      return true;
    }
    if (input.taskId === null) return false;
    const result = await setSelectionCommand({
      environmentId: input.environmentId,
      input: { taskId: input.taskId, selection: next },
    });
    if (result._tag === "Failure" || !result.value.ok) return false;
    refresh();
    return true;
  };

  const clear = async (): Promise<boolean> => {
    if (draftMode) {
      if (!input.draftId) return false;
      useComposerDraftStore.getState().setDraftThreadContext(input.draftId, {
        expertSelection: null,
      });
      return true;
    }
    if (input.taskId === null) return false;
    const result = await clearSelectionCommand({
      environmentId: input.environmentId,
      input: { taskId: input.taskId },
    });
    if (result._tag === "Failure" || !result.value.ok) return false;
    refresh();
    return true;
  };

  return {
    catalog,
    selection,
    loading,
    error,
    refresh,
    select,
    clear,
  };
}
