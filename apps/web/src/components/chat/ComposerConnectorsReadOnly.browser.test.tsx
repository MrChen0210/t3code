import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import type { ConnectorView } from "@t3tools/contracts";

import { render } from "../../../test/render";
import { ComposerConnectorsPage } from "./ComposerConnectorsPage";

const connector: ConnectorView = {
  id: "readonly-example",
  access: "read-only",
  readOnlyTools: ["lookup_docs"],
  name: "只读连接器",
  summary: "只读 MCP 服务器",
  category: "MCP",
  source: "全局配置",
  transportType: "stdio",
  configScope: "global",
  connectionStatus: "disconnected",
  enabled: true,
  effectiveSource: "global",
  globalEnabled: true,
  projectEnabled: null,
  taskEnabled: null,
  tools: [],
  toolsDiscovery: "not-checked",
  recentUsedAt: null,
};

it("shows read-only access state", async () => {
  await using _screen = await render(
    <ComposerConnectorsPage open onOpenChange={() => undefined} connectors={[connector]} />,
  );
  await expect.element(page.getByRole("heading", { name: "只读连接器" })).toBeVisible();
  await expect.element(page.getByText("只读")).toBeVisible();
});

it("session authorization buttons remain available and revoke clears task enabled", async () => {
  const onSetTaskEnabled = async (name: string, enabled: boolean) => {
    expect(name).toBe("只读连接器");
    expect(enabled).toBe(false);
    return true;
  };
  await using _screen = await render(
    <ComposerConnectorsPage
      open
      onOpenChange={() => undefined}
      connectors={[{ ...connector, taskEnabled: true, effectiveSource: "task" }]}
      onSetTaskEnabled={onSetTaskEnabled}
    />,
  );
  (page.getByRole("button", { name: "撤销会话授权" }).element() as HTMLElement).click();
  await expect.element(page.getByRole("button", { name: "本会话停用" })).toBeVisible();
});
