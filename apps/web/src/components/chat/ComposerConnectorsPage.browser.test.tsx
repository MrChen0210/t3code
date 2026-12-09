import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { useState } from "react";
import type { ConnectorView } from "@t3tools/contracts";

import { render } from "../../../test/render";
import { ComposerConnectorsPage } from "./ComposerConnectorsPage";

const connector: ConnectorView = {
  id: "example",
  name: "示例连接器",
  summary: "本地示例配置",
  category: "自定义",
  source: "全局配置",
  transportType: "stdio",
  configScope: "global",
  connectionStatus: "disconnected",
  enabled: true,
  settingsEnabled: true,
  effectiveSource: "global",
  globalEnabled: true,
  projectEnabled: null,
  taskEnabled: null,
  tools: [],
  toolsDiscovery: "not-checked",
  recentUsedAt: null,
};

it("shows honest connector empty state and filters", async () => {
  await using _screen = await render(<ComposerConnectorsPage open onOpenChange={vi.fn()} />);
  await expect.element(page.getByText("连接器管理")).toBeVisible();
  await expect.element(page.getByPlaceholder("搜索连接器")).toBeVisible();
  for (const label of ["全部", "专家推荐", "已连接", "本会话已启用"]) {
    await expect.element(page.getByRole("button", { name: label })).toBeVisible();
  }
  await expect.element(page.getByText("暂无连接器配置")).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "添加自定义连接器（后续接入）" }))
    .toBeDisabled();
});

it("searches and shows connector detail without fake tools", async () => {
  await using _screen = await render(
    <ComposerConnectorsPage open onOpenChange={vi.fn()} connectors={[connector]} />,
  );
  await userEvent.type(page.getByPlaceholder("搜索连接器"), "示例");
  await expect.element(page.getByText("示例连接器")).toBeVisible();
  await expect.element(page.getByText("请选择连接器查看详情")).toBeVisible();
  expect(page.getByText("连接成功").elements()).toHaveLength(0);
});

it("shows expert recommendations and only toggles the session on explicit action", async () => {
  const setOverrides = vi.fn(async () => true);
  await using _screen = await render(
    <ComposerConnectorsPage
      open
      onOpenChange={vi.fn()}
      connectors={[connector]}
      recommendedConnectorIds={["example"]}
      threadId={"thread-1" as never}
      onSetThreadToolOverrides={setOverrides}
    />,
  );
  await expect.element(page.getByText("专家推荐", { exact: true }).first()).toBeVisible();
  await expect.element(page.getByText("已连接", { exact: true }).first()).toBeVisible();
  page
    .getByRole("button", { name: /示例连接器/ })
    .element()
    .dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await expect
    .element(page.getByText("当前专家推荐此连接器；推荐不会自动授权工具。"))
    .toBeVisible();
  expect(setOverrides).toHaveBeenCalledTimes(0);
  page
    .getByRole("button", { name: "停用本会话" })
    .element()
    .dispatchEvent(new MouseEvent("click", { bubbles: true }));
  expect(setOverrides).toHaveBeenCalledWith({ mcpServers: { example: false } });
});

function DraftHarness() {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <textarea aria-label="草稿" defaultValue="" />
      <select aria-label="模型" defaultValue="gpt-5">
        <option value="gpt-5">GPT-5</option>
        <option value="claude">Claude</option>
      </select>
      <button type="button" onClick={() => setOpen(true)}>
        打开连接器
      </button>
      <ComposerConnectorsPage open={open} onOpenChange={setOpen} />
    </div>
  );
}

it("keeps draft and selected model when the connector page closes", async () => {
  await using _screen = await render(<DraftHarness />);
  const draft = page.getByLabelText("草稿");
  await userEvent.type(draft, "保留的草稿");
  await userEvent.selectOptions(page.getByLabelText("模型"), "claude");
  await userEvent.click(page.getByRole("button", { name: "打开连接器" }));
  await expect.element(page.getByText("连接器管理")).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(page.getByLabelText("草稿")).toHaveValue("保留的草稿");
  await expect.element(page.getByLabelText("模型")).toHaveValue("claude");
});
