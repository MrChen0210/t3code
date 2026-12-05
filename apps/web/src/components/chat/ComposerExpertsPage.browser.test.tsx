import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ComposerExpertsPage } from "./ComposerExpertsPage";

const catalog = {
  experts: [
    {
      id: "builtin.code-review",
      name: "代码审查专家",
      initials: "CR",
      icon: "review",
      description: "审查改动。",
      category: "质量",
      tags: ["审查"],
      instructions: "你是审查专家。",
      source: "builtin",
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
  ],
  teams: [],
  recent: [],
} as const;

const expertState = {
  catalog,
  selection: null,
  loading: false,
  error: null,
  refresh: vi.fn(),
  select: vi.fn(async () => true),
  clear: vi.fn(async () => true),
} as never;

it("shows the full expert page with four tabs and disabled confirm", async () => {
  await using _screen = await render(
    <ComposerExpertsPage
      open
      onOpenChange={vi.fn()}
      environmentId={"env" as never}
      taskId="task"
      expertState={expertState}
    />,
  );
  await expect.element(page.getByRole("dialog")).toBeVisible();
  await expect.element(page.getByText("选择专家")).toBeVisible();
  for (const label of ["专家", "专家团", "我的专家", "我的专家团"]) {
    await expect.element(page.getByRole("button", { name: label })).toBeVisible();
  }
  await expect.element(page.getByRole("button", { name: "确认" })).toBeDisabled();
});
