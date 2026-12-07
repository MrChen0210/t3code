import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ComposerAttachButton } from "./ComposerAttachmentStrip";
import { ComposerSkillsPanel } from "./ComposerSkillsPanel";

const skill = {
  name: "code-review",
  displayName: "代码审查",
  description: "审查代码改动",
  path: "/home/test/.codex/skills/code-review",
  scope: "personal",
  enabled: true,
} as const;

it("shows real installed skills and the P4-b add entry", async () => {
  await using _screen = await render(
    <ComposerAttachButton
      onOpenPicker={vi.fn()}
      skills={[]}
      skillsPanel={
        <ComposerSkillsPanel environmentId={"env" as never} projectId={null} skills={[skill]} />
      }
    />,
  );
  await userEvent.click(page.getByRole("button", { name: "Add" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Skills" }));
  await expect.element(page.getByText("代码审查")).toBeVisible();
  await expect.element(page.getByText("管理技能")).toBeDisabled();
});

it("shows an empty state when no skills are installed", async () => {
  await using _screen = await render(
    <ComposerAttachButton
      onOpenPicker={vi.fn()}
      skills={[]}
      skillsPanel={
        <ComposerSkillsPanel environmentId={"env" as never} projectId={null} skills={[]} />
      }
    />,
  );
  await userEvent.click(page.getByRole("button", { name: "Add" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Skills" }));
  await expect.element(page.getByText("暂无已安装技能")).toBeVisible();
});

it("hides a skill disabled at thread level from the available list", async () => {
  await using _screen = await render(
    <ComposerAttachButton
      onOpenPicker={vi.fn()}
      skills={[]}
      skillsPanel={
        <ComposerSkillsPanel
          environmentId={"env" as never}
          projectId={null}
          skills={[skill]}
          threadId={"thread" as never}
          threadOverrides={{ skills: { "code-review": false } }}
          onSetThreadToolOverrides={async () => true}
        />
      }
    />,
  );
  await userEvent.click(page.getByRole("button", { name: "Add" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Skills" }));
  await expect.element(page.getByText("当前任务没有可用技能，请在技能管理中开启")).toBeVisible();
  expect(page.getByText("代码审查").elements()).toHaveLength(0);
});
