import { EnvironmentId, ProjectId, ThreadId, type ExpertSelection } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { DraftId, useComposerDraftStore } from "../../composerDraftStore";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { useExpertSelection } from "./useExpertSelection";

const environmentId = EnvironmentId.make("env");
const projectId = ProjectId.make("project");
const draftId = DraftId.make("draft-expert-selection");

function Harness() {
  const state = useExpertSelection({
    environmentId,
    taskId: null,
    draftId,
    draftMode: true,
  });
  return (
    <div>
      <button type="button" onClick={() => void state.select({ expertId: "builtin.code-review" })}>
        select expert
      </button>
      <button type="button" onClick={() => void state.clear()}>
        clear expert
      </button>
      <span data-testid="selection">
        {state.selection?.expertId ?? state.selection?.teamId ?? "none"}
      </span>
    </div>
  );
}

it("keeps draft expert selection in the draft store instead of the server task", async () => {
  useComposerDraftStore.setState(useComposerDraftStore.getInitialState(), true);
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(environmentId, projectId), draftId, {
      threadId: ThreadId.make("thread-draft"),
    });

  await using _screen = await render(<Harness />);
  await userEvent.click(page.getByRole("button", { name: "select expert" }));
  await expect.element(page.getByTestId("selection")).toHaveTextContent("builtin.code-review");
  expect(useComposerDraftStore.getState().getDraftSession(draftId)?.expertSelection).toEqual({
    expertId: "builtin.code-review",
  } satisfies ExpertSelection);

  await userEvent.click(page.getByRole("button", { name: "clear expert" }));
  await expect.element(page.getByTestId("selection")).toHaveTextContent("none");
  expect(
    useComposerDraftStore.getState().getDraftSession(draftId)?.expertSelection,
  ).toBeUndefined();
});
