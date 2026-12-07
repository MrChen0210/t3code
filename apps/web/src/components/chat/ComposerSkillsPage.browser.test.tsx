import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ComposerSkillsPage } from "./ComposerSkillsPage";

it("opens the skills manager with the workspace rail, cards actions and install entry", async () => {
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
  await expect.element(page.getByText("全局工作区")).toBeVisible();
  await expect.element(page.getByRole("button", { name: /全部 Agents/ })).toBeVisible();
  await expect.element(page.getByPlaceholder("搜索技能…")).toBeVisible();
  await expect.element(page.getByRole("button", { name: "添加 Skill" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "检查更新" })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "全部更新" })).toBeVisible();
});
