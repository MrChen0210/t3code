import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";
import { SkillsInstallPage } from "./SkillsInstallPage";

const data = vi.hoisted(() => ({
  market: {
    ok: true,
    view: {
      tab: "all",
      query: "",
      items: [
        {
          id: "anthropics/skills/pdf",
          source: "anthropics/skills",
          skillId: "pdf",
          name: "pdf",
          installs: 245736,
          installable: true,
        },
      ],
      sources: ["anthropics/skills"],
      limitations: [],
    },
  },
  preview: {
    source: { kind: "market", source: "anthropics/skills", skillId: "pdf", name: "pdf" },
    name: "pdf",
    description: "读取、生成和检查 PDF 文档",
    tags: ["文档"],
    fileCount: 8,
    totalBytes: 2048,
    scriptCount: 0,
    binaryCount: 0,
    contentHash: "hash-pdf",
    files: [],
    duplicate: false,
    warnings: [],
  },
}));

const scanControl = vi.hoisted(() => ({
  resolve: undefined as ((value: unknown) => void) | undefined,
}));

vi.mock("../../state/skillLibrary", async () => {
  return {
    skillMarketList: { label: "test-market-list" },
    skillLibraryScan: { label: "test-scan" },
    skillLibraryInstall: { label: "test-install" },
    skillLibraryCreate: { label: "test-create" },
  };
});

vi.mock("../../state/skillDeployment", () => ({
  skillDeploy: { label: "test-deploy" },
}));

vi.mock("../../state/use-atom-command", async () => {
  const { AsyncResult } = await import("effect/reactivity");
  return {
    useAtomCommand: (command: { readonly label?: string }) => async () => {
      if (command.label === "test-market-list") return AsyncResult.success(data.market);
      if (command.label === "test-scan")
        return new Promise((resolve) => {
          scanControl.resolve = (value) => resolve(value);
        });
      return AsyncResult.success({ ok: true });
    },
  };
});

it("opens the install confirmation immediately and includes 研伴 in the agent list", async () => {
  await page.viewport(1440, 1000);
  const agent = {
    provider: "claude",
    name: "Claude",
    instanceId: "claude",
    driverKind: "claudeAgent",
    targets: [
      {
        id: "claude.global.user.0",
        provider: "claude",
        scope: "global" as const,
        rootPath: "/tmp",
        available: true,
        reason: "",
      },
    ],
    assignedCount: 0,
  };
  await using _screen = await render(
    <SkillsInstallPage
      environmentId={"env" as never}
      projectId={null}
      agents={[agent]}
      records={[]}
      onBack={vi.fn()}
      onInstalled={vi.fn()}
      pickFolder={undefined}
      pickSkillArchive={undefined}
    />,
  );
  await expect.element(page.getByText("安装 Skills")).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: "安装" }));
  await expect.element(page.getByText("正在准备安装")).toBeVisible();
  scanControl.resolve?.({ _tag: "Success", value: { ok: true, preview: data.preview } });
  await expect.element(page.getByRole("checkbox", { name: "研伴" })).toBeVisible();
  await expect.element(page.getByText("分配给 Agent（默认安装到研伴）")).toBeVisible();
});
