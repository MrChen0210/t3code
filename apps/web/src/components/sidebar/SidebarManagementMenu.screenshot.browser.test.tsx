import "../../index.css";
import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { SidebarManagementMenu } from "./SidebarManagementMenu";

function SidebarSample() {
  return (
    <div className="flex min-h-screen w-80 flex-col bg-sidebar p-3 text-sidebar-foreground">
      <div className="mb-2 px-2 text-2xs font-medium text-sidebar-muted-foreground">工作区</div>
      <SidebarManagementMenu />
      <div className="mt-1 flex h-8 items-center rounded-md px-2 text-sm text-sidebar-muted-foreground">
        示例项目
      </div>
      <div className="mt-1 flex h-8 items-center rounded-md px-2 text-sm text-sidebar-muted-foreground">
        示例任务
      </div>
    </div>
  );
}

it("captures the sidebar management hover flyout in light mode", async () => {
  await page.viewport(760, 420);
  await using _screen = await render(<SidebarSample />);
  await userEvent.hover(page.getByRole("button", { name: "专家·技能·连接器" }));
  await expect.element(page.getByRole("menu")).toBeVisible();
  await page.screenshot({ path: "__screenshots__/sidebar-management-hover-light.png" });
});

it("captures the sidebar management hover flyout in dark mode", async () => {
  await page.viewport(760, 420);
  document.documentElement.classList.add("dark");
  try {
    await using _screen = await render(<SidebarSample />);
    await userEvent.hover(page.getByRole("button", { name: "专家·技能·连接器" }));
    await expect.element(page.getByRole("menu")).toBeVisible();
    await page.screenshot({ path: "__screenshots__/sidebar-management-hover-dark.png" });
  } finally {
    document.documentElement.classList.remove("dark");
  }
});
