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

const libraryRecord = {
  id: "skill.code-review",
  name: "code-review",
  description: "审查代码改动",
  tags: [],
  sourceType: "agent-scan",
  sourcePath: "/home/test/.codex/skills/code-review",
  importedAt: "2026-12-07T00:00:00.000Z",
  contentHash: "hash-code-review",
  skillMdPath: "SKILL.md",
  libraryPath: "skill-library/skill.code-review",
  fileCount: 1,
  totalBytes: 100,
  scriptCount: 0,
  binaryCount: 0,
  conflictStatus: "none",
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
  await expect
    .element(page.getByText("暂无可用技能；技能库为空，请到“管理技能”扫描并导入本机已有技能。"))
    .toBeVisible();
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

it("explains when the current Agent has no skill discovery seam", async () => {
  await using _screen = await render(
    <ComposerAttachButton
      onOpenPicker={vi.fn()}
      skills={[]}
      skillsPanel={
        <ComposerSkillsPanel
          environmentId={"env" as never}
          projectId={null}
          skills={[]}
          agentLabel="未接入 Agent"
          skillsSupported={false}
          libraryRecords={[libraryRecord]}
        />
      }
    />,
  );
  await userEvent.click(page.getByRole("button", { name: "Add" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Skills" }));
  await expect
    .element(
      page.getByText(
        "未接入 Agent 未接入技能发现/注入；技能库已有 1 项。请到“管理技能”查看支持范围。",
      ),
    )
    .toBeVisible();
});

it("points to management when the library has skills but this Agent has none assigned", async () => {
  const onManageSkills = vi.fn();
  await using _screen = await render(
    <ComposerAttachButton
      onOpenPicker={vi.fn()}
      skills={[]}
      skillsPanel={
        <ComposerSkillsPanel
          environmentId={"env" as never}
          projectId={null}
          skills={[]}
          skillsSupported
          libraryRecords={[libraryRecord]}
          onManageSkills={onManageSkills}
        />
      }
    />,
  );
  await userEvent.click(page.getByRole("button", { name: "Add" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Skills" }));
  await expect
    .element(page.getByText("当前 Agent 还没有分配可用技能；技能库已有 1 项，请到“管理技能”分配。"))
    .toBeVisible();
  await userEvent.click(page.getByRole("menuitem", { name: "管理技能" }));
  expect(onManageSkills).toHaveBeenCalledOnce();
});
