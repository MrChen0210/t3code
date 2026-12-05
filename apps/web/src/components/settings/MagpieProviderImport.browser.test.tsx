import type { MagpiePreview } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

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
  skipped: ["ChatGPT/Codex", "Antigravity"],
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
        { id: "codearts/kimi-k3.1-pro", name: "Kimi-K3.1-Pro" },
      ],
    },
    {
      key: "doubao",
      name: "豆包工作",
      imported: false,
      autoSync: true,
      models: [
        "kimi-k3-1-pro-highspeed",
        "qwen4-max",
        "glm-5-4",
        "mimo-v2-6-pro",
        "mimo-v2-6-flash",
        "pro",
      ].map((id) => ({ id: `doubao/${id}`, name: `豆包 ${id}` })),
    },
  ],
};

it("imports CodeArts and 豆包工作 while native suppliers only appear in the skip notice", async () => {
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
  await expect.element(page.getByText(/Skipped ChatGPT\/Codex, Antigravity:/)).toBeVisible();
  await expect.element(page.getByText(/T3 Code already has native providers/)).toBeVisible();

  // Native suppliers are not importable rows, even through select-all.
  expect(document.querySelector('[aria-label="Select ChatGPT/Codex"]')).toBeNull();
  expect(document.querySelector('[aria-label="Select Antigravity"]')).toBeNull();
  expect(document.querySelectorAll('[aria-label^="Select "]').length).toBe(2);

  const importedNames = preview.groups.flatMap((group) => group.models.map((model) => model.name));
  expect(importedNames.some((name) => /ChatGPT|Antigravity/i.test(name))).toBe(false);

  await userEvent.click(page.getByRole("button", { name: "Import selected providers" }));
  expect(mocks.importProviders).toHaveBeenCalledWith({
    environmentId: "local",
    input: { keys: ["codearts", "doubao"], autoSync: true },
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
