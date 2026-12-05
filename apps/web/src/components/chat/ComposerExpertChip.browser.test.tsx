import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { ComposerExpertChip } from "./ComposerExpertChip";

const expert = {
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
} as const;

it("shows the selected expert chip and removes it", async () => {
  const onRemove = vi.fn();
  await using _screen = await render(
    <ComposerExpertChip
      selection={{ expertId: expert.id }}
      experts={[expert]}
      teams={[]}
      onRemove={onRemove}
    />,
  );
  await expect.element(page.getByText("代码审查专家")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "移除专家选择" }));
  expect(onRemove).toHaveBeenCalledOnce();
});

it("shows a team member count", async () => {
  await using _screen = await render(
    <ComposerExpertChip
      selection={{ teamId: "team.review" }}
      experts={[expert]}
      teams={[
        {
          id: "team.review",
          name: "审查小组",
          description: "团队",
          memberIds: [expert.id, "builtin.agent-engineer"],
          source: "custom",
          createdAt: "2026-01-01T00:00:00.000Z",
          updatedAt: "2026-01-01T00:00:00.000Z",
        },
      ]}
      onRemove={vi.fn()}
    />,
  );
  await expect.element(page.getByText(/2 位成员/)).toBeVisible();
});
