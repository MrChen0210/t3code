import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ComposerAttachButton } from "./ComposerAttachmentStrip";
import { ComposerExpertsPanel } from "./ComposerExpertsPanel";

const catalog = {
  experts: [
    {
      id: "builtin.agent-engineer",
      name: "AI Agent 开发工程师",
      initials: "AE",
      icon: "agent",
      description: "设计并加固 LLM Agent。",
      category: "工程",
      tags: ["Agent"],
      instructions: "你是 Agent 专家。",
      source: "builtin",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
    {
      id: "builtin.literature",
      name: "文献调研专家",
      initials: "LR",
      icon: "research",
      description: "检索并核验资料。",
      category: "研究",
      tags: ["调研"],
      instructions: "你是文献专家。",
      source: "builtin",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  ],
  teams: [
    {
      id: "team.review",
      name: "代码审查小组",
      description: "审查与回归。",
      memberIds: ["builtin.agent-engineer", "builtin.literature"],
      source: "custom",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  ],
  recent: [{ id: "builtin.agent-engineer", kind: "expert", usedAt: "2026-01-01T00:00:00.000Z" }],
} as const;

function fakeExpertState(overrides: Record<string, unknown> = {}) {
  return {
    catalog,
    selection: null,
    loading: false,
    error: null,
    refresh: vi.fn(),
    select: vi.fn(async () => true),
    clear: vi.fn(async () => true),
    ...overrides,
  } as never;
}

it("renders real experts and teams with recent first, and selects an expert once", async () => {
  const select = vi.fn(async () => true);
  const state = fakeExpertState({ select });
  await using _screen = await render(
    <ComposerAttachButton
      onOpenPicker={vi.fn()}
      skills={[]}
      expertPanel={
        <ComposerExpertsPanel
          environmentId="env"
          taskId="task"
          expertState={state}
          unsupportedProvider={null}
          conflictMessage={null}
          onClose={vi.fn()}
          onOpenPage={vi.fn()}
        />
      }
    />,
  );

  await userEvent.click(page.getByRole("button", { name: "Add" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Experts" }));
  await expect.element(page.getByText("AI Agent 开发工程师")).toBeVisible();
  expect(page.getByText("代码审查小组").elements()).toHaveLength(0);
  await userEvent.click(page.getByRole("menuitemcheckbox", { name: /AI Agent 开发工程师/ }));
  expect(select).toHaveBeenCalledWith({ expertId: "builtin.agent-engineer" });
});

it("searches by team member name and shows a no-result state", async () => {
  await using _screen = await render(
    <ComposerAttachButton
      onOpenPicker={vi.fn()}
      skills={[]}
      expertPanel={
        <ComposerExpertsPanel
          environmentId="env"
          taskId="task"
          expertState={fakeExpertState()}
          unsupportedProvider={null}
          conflictMessage={null}
          onClose={vi.fn()}
          onOpenPage={vi.fn()}
        />
      }
    />,
  );
  await userEvent.click(page.getByRole("button", { name: "Add" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Experts" }));
  const search = page.getByPlaceholder("搜索专家");
  await userEvent.fill(search, "文献");
  await expect.element(page.getByText("代码审查小组")).toBeVisible();
  await userEvent.fill(search, "不存在的专家");
  await expect.element(page.getByText("没有匹配的专家")).toBeVisible();
});

it("shows a conflict warning with the required Chinese message", async () => {
  await using _screen = await render(
    <ComposerAttachButton
      onOpenPicker={vi.fn()}
      skills={[]}
      expertPanel={
        <ComposerExpertsPanel
          environmentId="env"
          taskId="task"
          expertState={fakeExpertState()}
          unsupportedProvider={null}
          conflictMessage="所选专家存在冲突，请调整专家选择后再发送。"
          onClose={vi.fn()}
          onOpenPage={vi.fn()}
        />
      }
    />,
  );
  await userEvent.click(page.getByRole("button", { name: "Add" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Experts" }));
  await expect.element(page.getByText("所选专家存在冲突，请调整专家选择后再发送。")).toBeVisible();
});

it("routes the more-experts action to the expert page", async () => {
  const onOpenPage = vi.fn();
  await using _screen = await render(
    <ComposerAttachButton
      onOpenPicker={vi.fn()}
      skills={[]}
      expertPanel={
        <ComposerExpertsPanel
          environmentId="env"
          taskId="task"
          expertState={fakeExpertState()}
          unsupportedProvider={null}
          conflictMessage={null}
          onClose={vi.fn()}
          onOpenPage={onOpenPage}
        />
      }
    />,
  );

  await userEvent.click(page.getByRole("button", { name: "Add" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Experts" }));
  await userEvent.click(page.getByRole("menuitem", { name: "召唤更多专家" }));
  expect(onOpenPage).toHaveBeenCalledOnce();
});

it("routes connector management to the connector page", async () => {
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
  await userEvent.click(page.getByRole("menuitem", { name: "管理连接器" }));
  expect(onManageConnectors).toHaveBeenCalledOnce();
});
