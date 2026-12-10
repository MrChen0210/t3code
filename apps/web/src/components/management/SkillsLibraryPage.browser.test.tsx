import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";
import { SkillsLibraryPage } from "./SkillsLibraryPage";

const data = vi.hoisted(() => {
  const records = [
    {
      id: "skill.pdf",
      name: "pdf",
      description: "读取、生成和检查 PDF 文档",
      tags: ["文档", "效率"],
      sourceType: "market",
      sourcePath: "skills.sh:anthropics/skills/pdf",
      sourceUrl: "https://github.com/anthropics/skills.git",
      sourceLabel: "skills.sh · @anthropics/skills",
      importedAt: "2026-12-07T00:00:00.000Z",
      contentHash: "hash-pdf",
      skillMdPath: "SKILL.md",
      libraryPath: "skill-library/skill.pdf",
      fileCount: 8,
      totalBytes: 2048,
      scriptCount: 0,
      binaryCount: 0,
      conflictStatus: "none",
    },
  ];
  const targets = [
    {
      id: "claude.global.user.0",
      provider: "claude",
      scope: "global",
      rootPath: "",
      available: true,
      reason: "",
    },
  ];
  const deployments = [
    {
      id: "deploy.1",
      libraryRecordId: "skill.pdf",
      skillName: "pdf",
      contentHash: "hash-pdf",
      targetId: "claude.global.user.0",
      provider: "claude",
      scope: "global",
      targetRoot: "/tmp",
      targetPath: "/tmp/pdf",
      managedPath: "skill-library/skill.pdf",
      method: "junction",
      deployedAt: "2026-12-07T00:00:00.000Z",
      status: "synced",
    },
  ];
  const market = {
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
          isOfficial: true,
          installable: true,
        },
        {
          id: "vercel-labs/skills/find-skills",
          source: "vercel-labs/skills",
          skillId: "find-skills",
          name: "find-skills",
          installs: 4700000,
          isOfficial: true,
          installable: true,
        },
      ],
      sources: ["anthropics/skills", "vercel-labs/skills"],
      limitations: [],
    },
  };
  const preview = {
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
  };
  return { records, targets, deployments, market, preview };
});

const scanControl = vi.hoisted(() => ({
  resolve: undefined as ((value: unknown) => void) | undefined,
}));

vi.mock("../../state/skillLibrary", async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  return {
    skillLibraryQuery: () =>
      Atom.make(AsyncResult.success({ records: data.records, diagnostics: [] })),
    skillMarketList: { label: "test-market-list" },
    skillLibraryCreate: { label: "test-create" },
    skillLibraryScan: { label: "test-scan" },
    skillLibraryInstall: { label: "test-install" },
  };
});

vi.mock("../../state/skillDeployment", async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  return {
    skillDeploymentTargetsQuery: () => Atom.make(AsyncResult.success({ targets: data.targets })),
    skillDeploymentRecordsQuery: () =>
      Atom.make(AsyncResult.success({ records: data.deployments })),
    skillDeploy: { label: "test-deploy" },
  };
});

vi.mock("../../state/use-atom-command", async () => {
  const { AsyncResult } = await import("effect/reactivity");
  return {
    useAtomCommand: (command: { readonly label?: string }) => async () => {
      if (command.label === "test-market-list") return AsyncResult.success(data.market);
      if (command.label === "test-scan")
        return new Promise((resolve) => {
          scanControl.resolve = (value) => resolve(value);
        });
      if (command.label === "test-create") return AsyncResult.success({ ok: true });
      return AsyncResult.success({ ok: true });
    },
  };
});

async function openPage(options?: { onManageAgentSkills?: () => void }) {
  await page.viewport(1440, 1000);
  const screen = await render(
    <SkillsLibraryPage
      environmentId={"env" as never}
      projectId={null}
      skills={[]}
      pickFolder={undefined}
      pickSkillArchive={undefined}
      onSkillsChanged={undefined}
      onManageAgentSkills={options?.onManageAgentSkills}
    />,
  );
  await expect.element(page.getByText("技能市场")).toBeVisible();
  return screen;
}

it("opens the other Agent skills manager from the market header", async () => {
  const onManageAgentSkills = vi.fn();
  await using _screen = await openPage({ onManageAgentSkills });
  await userEvent.click(page.getByRole("button", { name: "管理其他 Agent 技能" }));
  expect(onManageAgentSkills).toHaveBeenCalledOnce();
});

it("shows market sections and the installed skill view", async () => {
  await using _screen = await openPage();
  await expect.element(page.getByText("精选技能")).toBeVisible();
  await expect.element(page.getByText("find-skills").first()).toBeVisible();
  await expect.element(page.getByRole("button", { name: /已安装 1/ })).toBeVisible();
  await expect.element(page.getByRole("button", { name: "添加技能" })).toBeVisible();
  await userEvent.click(page.getByRole("button", { name: /已安装 1/ }));
  await expect.element(page.getByText("已安装技能")).toBeVisible();
  await expect.element(page.getByPlaceholder("搜索已安装技能")).toBeVisible();
  await expect.element(page.getByRole("button", { name: /批量管理/ })).toBeVisible();
  await expect.element(page.getByRole("switch", { name: "pdf 启停" })).toBeVisible();
});

it("shows add menu and create dialog", async () => {
  await using _screen = await openPage();
  await userEvent.click(page.getByRole("button", { name: "添加技能" }));
  for (const label of ["查找技能", "上传技能", "创建技能"]) {
    await expect.element(page.getByRole("menuitem", { name: label })).toBeVisible();
  }
  await userEvent.click(page.getByRole("menuitem", { name: "创建技能" }));
  await expect.element(page.getByRole("dialog", { name: "创建技能" })).toBeVisible();
});

it("opens an install confirmation immediately and lists 研伴", async () => {
  await using _screen = await openPage();
  await userEvent.click(page.getByRole("button", { name: "添加" }).first());
  await expect.element(page.getByText("正在准备安装")).toBeVisible();
  await expect.element(page.getByText(/正在获取「/)).toBeVisible();
  scanControl.resolve?.({ _tag: "Success", value: { ok: true, preview: data.preview } });
  await expect.element(page.getByText("分配给 Agent（默认安装到研伴）")).toBeVisible();
  await expect.element(page.getByRole("checkbox", { name: "研伴" })).toBeVisible();
});
