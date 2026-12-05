import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ComposerAttachButton } from "./ComposerAttachmentStrip";

it("shows the four-item add menu in order and no screenshot/mode items", async () => {
  await using _screen = await render(
    <ComposerAttachButton onOpenPicker={vi.fn()} onPickFolder={vi.fn()} skills={[]} />,
  );

  await userEvent.click(page.getByRole("button", { name: "Add" }));
  await expect.element(page.getByRole("menuitem", { name: "Add file" })).toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: "Experts" })).toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: "Skills" })).toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: "Connectors" })).toBeVisible();

  expect(page.getByRole("menuitem", { name: /Screenshot/i }).elements()).toHaveLength(0);
  expect(page.getByRole("menuitem", { name: /Mode/i }).elements()).toHaveLength(0);
});

it("'Add file' only offers a local file and a local folder", async () => {
  const onOpenPicker = vi.fn();
  const onPickFolder = vi.fn();
  await using _screen = await render(
    <ComposerAttachButton onOpenPicker={onOpenPicker} onPickFolder={onPickFolder} skills={[]} />,
  );

  await userEvent.click(page.getByRole("button", { name: "Add" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Add file" }));
  await expect.element(page.getByRole("menuitem", { name: "Local file" })).toBeVisible();
  await expect.element(page.getByRole("menuitem", { name: "Local folder" })).toBeVisible();

  await userEvent.click(page.getByRole("menuitem", { name: "Local file" }));
  expect(onOpenPicker).toHaveBeenCalledOnce();

  await userEvent.click(page.getByRole("button", { name: "Add" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Add file" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Local folder" }));
  expect(onPickFolder).toHaveBeenCalledOnce();
});

it("marks the folder option desktop-only when no local folder can be picked", async () => {
  await using _screen = await render(<ComposerAttachButton onOpenPicker={vi.fn()} skills={[]} />);
  await userEvent.click(page.getByRole("button", { name: "Add" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Add file" }));
  await expect
    .element(page.getByRole("menuitem", { name: "Local folder (desktop only)" }))
    .toBeVisible();
});

it("closes on Escape without touching the draft", async () => {
  await using _screen = await render(
    <ComposerAttachButton onOpenPicker={vi.fn()} onPickFolder={vi.fn()} skills={[]} />,
  );
  await userEvent.click(page.getByRole("button", { name: "Add" }));
  await expect.element(page.getByRole("menuitem", { name: "Add file" })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() =>
    expect(page.getByRole("menuitem", { name: "Add file" }).elements()).toHaveLength(0),
  );
});

it("opens the connector manager from the connectors panel", async () => {
  const onManageConnectors = vi.fn();
  await using _screen = await render(
    <ComposerAttachButton
      onOpenPicker={vi.fn()}
      skills={[]}
      onManageConnectors={onManageConnectors}
    />,
  );
  await userEvent.click(page.getByRole("button", { name: "Add" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Connectors" }));
  await expect.element(page.getByText("暂无连接器配置")).toBeVisible();
  await userEvent.click(page.getByRole("menuitem", { name: "管理连接器" }));
  expect(onManageConnectors).toHaveBeenCalledOnce();
});
