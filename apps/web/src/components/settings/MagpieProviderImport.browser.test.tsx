import type { MagpiePreview } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";

const mocks = vi.hoisted(() => ({
  preview: vi.fn(),
  importProviders: vi.fn(),
}));

vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: (command: { readonly label?: string }) =>
    command.label?.includes("magpie-import") ? mocks.importProviders : mocks.preview,
}));
vi.mock("../../state/session", async (original) => ({
  ...(await original()),
  readEnvironmentScope: () => true,
}));

import { MagpieProviderImport } from "./MagpieProviderImport";

const preview: MagpiePreview = {
  status: "ready",
  legacyAggregate: false,
  skipped: [],
  groups: [
    {
      key: "codearts",
      name: "CodeArts",
      imported: false,
      autoSync: true,
      models: [
        { id: "codearts/glm-5.3-flash", name: "GLM-5.3-Flash" },
        { id: "codearts/deepseek-v4.1-flash-1017", name: "DeepSeek-V4.1-Flash-1017" },
        { id: "codearts/kimi-k3", name: "Kimi-K3" },
      ],
    },
    {
      key: "doubao",
      name: "豆包工作",
      imported: false,
      autoSync: true,
      models: ["kimi-k3-1-pro-highspeed", "qwen4-max"].map((id) => ({
        id: `doubao/${id}`,
        name: `豆包 ${id}`,
      })),
    },
    {
      key: "codex",
      name: "Codex",
      imported: false,
      autoSync: true,
      models: [{ id: "codex/gpt-6.2-sol", name: "gpt-6.2-sol" }],
    },
    {
      key: "antigravity",
      name: "Antigravity",
      imported: false,
      autoSync: true,
      models: [{ id: "agy-cli/gemini-4-neon", name: "gemini-4-neon" }],
    },
  ],
};

it("offers every Magpie supplier — including Codex and Antigravity — as an independent, importable channel", async () => {
  mocks.preview.mockResolvedValue({ _tag: "Success", value: preview });
  mocks.importProviders.mockResolvedValue({ _tag: "Success", value: preview });
  await using _app = await render(
    <MagpieProviderImport
      environmentId={"local" as never}
      environmentLabel="This device"
      disabled={false}
    />,
  );
  await userEvent.click(page.getByRole("button", { name: /Import from Magpie/ }));

  await expect.element(page.getByText("CodeArts", { exact: true })).toBeVisible();
  await expect.element(page.getByText("豆包工作", { exact: true })).toBeVisible();
  await expect.element(page.getByText("Codex", { exact: true })).toBeVisible();
  await expect.element(page.getByText("Antigravity", { exact: true })).toBeVisible();
  await expect
    .element(page.getByText(/independent channel beside any native T3 Code provider/))
    .toBeVisible();

  const codeArts = page.getByRole("listitem").filter({ hasText: "CodeArts" });
  await expect.element(codeArts.getByText("CodeArts", { exact: true })).toBeVisible();
  const icon = codeArts.element().querySelector("img[data-icon-brand=codearts]");
  expect(icon).toBeInstanceOf(HTMLImageElement);
  await vi.waitFor(() => expect((icon as HTMLImageElement).naturalWidth).toBeGreaterThan(0));

  // The old "already native, skipped" copy is gone.
  expect(document.body.textContent ?? "").not.toMatch(/already has native providers/);
  expect(document.body.textContent ?? "").not.toMatch(/Skipped /);

  // All four suppliers are real, selectable rows.
  expect(document.querySelectorAll('[aria-label^="Select "]').length).toBe(4);
  expect(document.querySelector('[aria-label="Select Codex"]')).not.toBeNull();
  expect(document.querySelector('[aria-label="Select Antigravity"]')).not.toBeNull();

  await userEvent.click(page.getByRole("button", { name: "Import selected providers" }));
  expect(mocks.importProviders).toHaveBeenCalledWith({
    environmentId: "local",
    input: { keys: ["codearts", "doubao", "codex", "antigravity"], autoSync: true },
  });
});

it("explains an unreachable Magpie and disables importing", async () => {
  mocks.preview.mockResolvedValue({
    _tag: "Success",
    value: { ...preview, status: "unavailable", groups: [], skipped: [] },
  });
  await using _app = await render(
    <MagpieProviderImport
      environmentId={"local" as never}
      environmentLabel="This device"
      disabled={false}
    />,
  );
  await userEvent.click(page.getByRole("button", { name: /Import from Magpie/ }));
  await expect.element(page.getByText(/Magpie is not running/)).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Import selected providers" }))
    .not.toBeInTheDocument();
});
