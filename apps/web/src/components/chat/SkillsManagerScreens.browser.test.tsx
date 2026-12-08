import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";
import { ComposerSkillsPage } from "./ComposerSkillsPage";

const data = vi.hoisted(() => {
  const record = (
    id: string,
    name: string,
    description: string,
    fileCount: number,
    sourceType: string,
    sourceLabel: string,
  ) => ({
    id,
    name,
    description,
    tags: ["通用"],
    sourceType,
    sourcePath: `/tmp/${name}`,
    ...(sourceType === "git"
      ? {
          sourceUrl: "https://github.com/example/skills.git",
          sourceRef: "main",
          sourceCommit: "abc123",
        }
      : {}),
    importedAt: "2026-12-07T00:00:00.000Z",
    contentHash: `hash-${id}`,
    skillMdPath: "SKILL.md",
    libraryPath: `skill-library/${id}`,
    fileCount,
    totalBytes: 2048,
    scriptCount: 0,
    binaryCount: 0,
    conflictStatus: "none",
    sourceLabel,
  });
  const records = [
    record(
      "skill.code-review",
      "code-review",
      "审查代码改动并给出可执行的改进建议",
      12,
      "git",
      "Git",
    ),
    record(
      "skill.pdf",
      "pdf",
      "读取、生成和检查 PDF 文档",
      8,
      "market",
      "skills.sh · @anthropics/skills",
    ),
    record(
      "skill.frontend",
      "frontend-design",
      "为前端页面提供布局与视觉设计规范",
      24,
      "local-folder",
      "本地",
    ),
    record(
      "skill.weekly",
      "weekly-report",
      "整理一周工作记录并生成周报草稿",
      5,
      "local-folder",
      "本地",
    ),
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
    {
      id: "claude.global.managed.0",
      provider: "claude",
      scope: "global",
      rootPath: "",
      available: true,
      reason: "",
    },
    {
      id: "antigravity.global.config.0",
      provider: "antigravity",
      scope: "global",
      rootPath: "",
      available: true,
      reason: "",
    },
    {
      id: "antigravity.global.cli.0",
      provider: "antigravity",
      scope: "global",
      rootPath: "",
      available: true,
      reason: "",
    },
  ];
  const deployment = (
    id: string,
    libraryRecordId: string,
    skillName: string,
    provider: string,
    targetId: string,
    contentHash: string,
  ) => ({
    id,
    libraryRecordId,
    skillName,
    contentHash,
    targetId,
    provider,
    scope: "global",
    targetRoot: "/tmp",
    targetPath: `/tmp/${skillName}`,
    managedPath: `skill-library/${libraryRecordId}`,
    method: "junction",
    deployedAt: "2026-12-07T00:00:00.000Z",
    status: "synced",
  });
  const deployments = [
    deployment(
      "deploy.1",
      "skill.code-review",
      "code-review",
      "claude",
      "claude.global.user.0",
      "hash-skill.code-review",
    ),
    deployment("deploy.2", "skill.pdf", "pdf", "claude", "claude.global.user.0", "hash-skill.pdf"),
    deployment(
      "deploy.3",
      "skill.frontend",
      "frontend-design",
      "claude",
      "claude.global.user.0",
      "hash-skill.frontend",
    ),
    deployment(
      "deploy.4",
      "skill.code-review",
      "code-review",
      "antigravity",
      "antigravity.global.config.0",
      "hash-skill.code-review",
    ),
    deployment(
      "deploy.5",
      "skill.weekly",
      "weekly-report",
      "antigravity",
      "antigravity.global.config.0",
      "hash-skill.weekly",
    ),
  ];
  const market = {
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
      {
        id: "vercel-labs/skills/find-skills",
        source: "vercel-labs/skills",
        skillId: "find-skills",
        name: "find-skills",
        installs: 4700000,
        installable: true,
      },
      {
        id: "mattpocock/skills/grill-me",
        source: "mattpocock/skills",
        skillId: "grill-me",
        name: "grill-me",
        installs: 1700000,
        installable: true,
      },
      {
        id: "heygen-com/hyperframes/hyperframes",
        source: "heygen-com/hyperframes",
        skillId: "hyperframes",
        name: "hyperframes",
        installs: 1800000,
        installable: true,
      },
      {
        id: "example/local",
        source: "open.feishu.cn",
        skillId: "lark-doc",
        name: "lark-doc",
        installs: 202,
        installable: false,
      },
    ],
    sources: [
      "anthropics/skills",
      "vercel-labs/skills",
      "mattpocock/skills",
      "heygen-com/hyperframes",
      "open.feishu.cn",
    ],
    limitations: ["搜索使用 skills.sh 公开搜索接口", "榜单来自 skills.sh 公开页面内嵌数据"],
  };
  return { records, targets, deployments, market };
});

vi.mock("../../state/skillLibrary", async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  return {
    skillLibraryQuery: () =>
      Atom.make(AsyncResult.success({ records: data.records, diagnostics: [] })),
    skillLibraryImport: { label: "test-import" },
    skillLibraryScan: { label: "test-scan" },
    skillLibraryScanExisting: { label: "test-scan-existing" },
    skillLibraryImportExisting: { label: "test-import-existing" },
    skillLibraryInstall: { label: "test-install" },
    skillMarketList: { label: "test-market-list" },
  };
});

vi.mock("../../state/skillDeployment", async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  return {
    skillDeploymentTargetsQuery: () => Atom.make(AsyncResult.success({ targets: data.targets })),
    skillDeploymentRecordsQuery: () =>
      Atom.make(AsyncResult.success({ records: data.deployments })),
    skillDeploy: { label: "test-deploy" },
    skillUndeploy: { label: "test-undeploy" },
    skillLibraryDetail: { label: "test-detail" },
    skillLibraryDelete: { label: "test-delete" },
    skillLibraryCheckUpdates: { label: "test-check-updates" },
    skillLibraryUpdateAll: { label: "test-update-all" },
  };
});

vi.mock("../../state/use-atom-command", async () => {
  const { AsyncResult } = await import("effect/reactivity");
  return {
    useAtomCommand: (command: { readonly label?: string }) => async () => {
      if (command.label === "test-market-list")
        return AsyncResult.success({ ok: true, view: data.market });
      if (command.label === "test-scan-existing")
        return AsyncResult.success({
          ok: true,
          candidates: [],
          summary: {
            sources: 0,
            candidates: 0,
            new: 0,
            duplicate: 0,
            nameConflict: 0,
            skipped: 0,
            errors: 0,
          },
          diagnostics: [],
        });
      if (command.label === "test-import-existing")
        return AsyncResult.success({
          ok: true,
          items: [],
          imported: 0,
          assigned: 0,
          duplicates: 0,
          skipped: 0,
          failed: 0,
        });
      if (command.label === "test-check-updates") {
        return AsyncResult.success({
          ok: true,
          items: [],
          summary: { updateAvailable: 1, upToDate: 2, localModified: 0, noUpstream: 1, failed: 0 },
        });
      }
      return AsyncResult.success({ ok: true });
    },
  };
});

async function openManager(initialAgent?: string) {
  await page.viewport(1440, 1000);
  const screen = await render(
    <ComposerSkillsPage
      open
      onOpenChange={vi.fn()}
      environmentId={"env" as never}
      projectId={null}
      threadId={null}
      threadOverrides={undefined}
      onSetThreadToolOverrides={undefined}
      skills={[]}
      initialAgent={initialAgent}
    />,
  );
  await expect.element(page.getByRole("dialog")).toBeVisible();
  return screen;
}

it("captures the all-agents skills library", async () => {
  await using _screen = await openManager();
  await expect.element(page.getByText("code-review")).toBeVisible();
  await page.screenshot({ path: "__screenshots__/skills-library.png" });
});

it("captures the Claude agent skills page", async () => {
  await using _screen = await openManager("claude");
  await page.screenshot({ path: "__screenshots__/skills-agent.png" });
});

it("captures the install skills page", async () => {
  await using _screen = await openManager();
  (page.getByRole("button", { name: "添加 Skill" }).element() as HTMLElement).click();
  await expect.element(page.getByText("安装 Skills")).toBeVisible();
  await expect.element(page.getByText("find-skills")).toBeVisible();
  await page.screenshot({ path: "__screenshots__/skills-install.png" });
});
