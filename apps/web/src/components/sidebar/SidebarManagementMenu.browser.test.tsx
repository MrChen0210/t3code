import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { subscribeManagementPage } from "../../managementPageBus";
import { SidebarManagementMenu } from "./SidebarManagementMenu";

it("opens the management flyout on hover and routes each option", async () => {
  const onOpen = vi.fn();
  const unsubscribe = subscribeManagementPage(onOpen);
  try {
    await using _screen = await render(<SidebarManagementMenu />);
    const trigger = page.getByRole("button", { name: "专家·技能·连接器" });
    await userEvent.hover(trigger);
    await expect.element(page.getByRole("menu")).toBeVisible();
    // Moving into the flyout must not dismiss it.
    await userEvent.hover(page.getByRole("menu"));
    await expect.element(page.getByRole("menu")).toBeVisible();
    for (const [label, kind] of [
      ["专家", "experts"],
      ["技能", "skills"],
      ["连接器", "connectors"],
    ] as const) {
      await userEvent.hover(trigger);
      await expect.element(page.getByRole("menuitem", { name: label })).toBeVisible();
      await userEvent.click(page.getByRole("menuitem", { name: label }));
      expect(onOpen).toHaveBeenLastCalledWith(kind);
      await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
    }
  } finally {
    unsubscribe();
  }
});

it("supports keyboard open and Escape close, and click still opens", async () => {
  await using _screen = await render(<SidebarManagementMenu />);
  const trigger = page.getByRole("button", { name: "专家·技能·连接器" });
  trigger.element().focus();
  await expect.element(page.getByRole("menu")).toBeVisible();
  page.getByRole("menuitem", { name: "专家" }).element().focus();
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByRole("menu")).not.toBeInTheDocument();
  await userEvent.click(trigger);
  await expect.element(page.getByRole("menu")).toBeVisible();
});
