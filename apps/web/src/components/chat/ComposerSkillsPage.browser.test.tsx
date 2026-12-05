import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ComposerSkillsPage } from "./ComposerSkillsPage";

it("opens the real skills manager page with filters and search", async () => {
  await using _screen = await render(
    <ComposerSkillsPage
      open
      onOpenChange={vi.fn()}
      environmentId={"env" as never}
      projectId={null}
      threadId={null}
      threadOverrides={undefined}
      onSetThreadToolOverrides={undefined}
      skills={[]}
    />,
  );
  await expect.element(page.getByRole("dialog")).toBeVisible();
  await expect.element(page.getByText("技能管理")).toBeVisible();
  await expect.element(page.getByPlaceholder("搜索技能")).toBeVisible();
  for (const label of ["全部", "已安装", "最近使用"]) {
    await expect.element(page.getByRole("button", { name: label })).toBeVisible();
  }
  expect(page.getByRole("combobox").elements()).toHaveLength(3);
});
