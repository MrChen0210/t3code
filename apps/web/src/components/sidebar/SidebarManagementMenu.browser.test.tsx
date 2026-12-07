import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { subscribeManagementPage } from "../../managementPageBus";
import { SidebarManagementMenu } from "./SidebarManagementMenu";

it("opens the three management options and routes each selection", async () => {
  const onOpen = vi.fn();
  const unsubscribe = subscribeManagementPage(onOpen);
  try {
    await using _screen = await render(<SidebarManagementMenu />);
    const trigger = page.getByRole("button", { name: "专家·技能·连接器" });
    expect(trigger.element().textContent).toContain("专家·技能·连接器");
    expect(_screen.container.querySelector("svg.lucide-bot")).toBeNull();
    for (const [label, kind] of [
      ["专家", "experts"],
      ["技能", "skills"],
      ["连接器", "connectors"],
    ] as const) {
      await userEvent.click(page.getByRole("button", { name: "专家·技能·连接器" }));
      await expect.element(page.getByRole("menuitem", { name: label })).toBeVisible();
      await userEvent.click(page.getByRole("menuitem", { name: label }));
      expect(onOpen).toHaveBeenLastCalledWith(kind);
    }
  } finally {
    unsubscribe();
  }
});
