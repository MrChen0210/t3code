import { createMemoryHistory } from "@tanstack/react-router";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { ThreadId } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  CODEX_PROVIDER,
  ENVIRONMENT_ID,
  PROJECT_ID,
  installFakeEnvironment,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";

vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

it("uses the model picked in the composer when switching from Codex to Antigravity", async () => {
  using _environment = installFakeEnvironment([], {
    providers: [
      CODEX_PROVIDER,
      {
        ...CODEX_PROVIDER,
        instanceId: "antigravity",
        driver: "antigravity",
        models: [{ slug: "gemini-3-pro", name: "Gemini Pro", isCustom: false, capabilities: null }],
      },
    ],
    settings: {
      defaultModelSelection: { instanceId: "codex", model: "gpt-5.4" },
      providerInstances: { antigravity: { driver: "antigravity", enabled: true, config: {} } },
    },
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const draftId = DraftId.make("draft-switch-provider-warning");
  useComposerDraftStore
    .getState()
    .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, {
      threadId: ThreadId.make("reserved-switch-provider-warning"),
    });
  const router = getRouter(createMemoryHistory({ initialEntries: [`/draft/${draftId}`] }));
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });

  const warning = page.getByTestId("selected-model-warning");
  const codex = page.getByRole("button", { name: "GPT-5.4", exact: true });
  await expect.element(codex).toBeVisible();
  await expect.element(warning).not.toBeInTheDocument();
  await codex.click();
  await expect
    .poll(() =>
      Array.from(document.querySelectorAll("[data-model-picker-provider]"), (element) =>
        element.getAttribute("data-model-picker-provider"),
      ),
    )
    .toContain("antigravity");
  await page.getByRole("button", { name: /Antigravity/i }).click();
  await page.getByRole("option", { name: /Gemini Pro/ }).click();
  await expect.element(page.getByRole("button", { name: "Gemini Pro", exact: true })).toBeVisible();
  await expect.element(warning).not.toBeInTheDocument();
});
