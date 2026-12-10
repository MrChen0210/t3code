import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";
import { ManagementPage } from "./ManagementPage";

const expertState = {
  catalog: { experts: [], teams: [], recent: [] },
  selection: null,
  loading: false,
  error: null,
  refresh: vi.fn(),
  select: vi.fn(async () => true),
  clear: vi.fn(async () => true),
};

it("shows the four management tabs and the honest empty expert state", async () => {
  await using _screen = await render(
    <ManagementPage
      open
      initialTab="experts"
      onOpenChange={vi.fn()}
      environmentId={"env" as never}
      projectId={null}
      threadId={null}
      threadOverrides={undefined}
      onSetThreadToolOverrides={undefined}
      expertState={expertState as never}
      skills={[]}
      recommendedConnectorIds={[]}
    />,
  );
  for (const label of ["专家", "技能", "连接器", "管理技能"]) {
    await expect.element(page.getByRole("tab", { name: label })).toBeVisible();
  }
  await expect.element(page.getByPlaceholder("搜索专家")).toBeVisible();
  await expect.element(page.getByRole("button", { name: /我的专家/ })).toBeVisible();
  await expect.element(page.getByText("暂无专家数据")).toBeVisible();
});
