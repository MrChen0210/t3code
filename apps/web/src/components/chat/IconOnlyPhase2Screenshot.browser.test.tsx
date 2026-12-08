import "../../index.css";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { ProviderDriverKind } from "@t3tools/contracts";
import { render } from "../../../test/render";
import { ProviderInstanceIcon } from "./ProviderInstanceIcon";

const codex = ProviderDriverKind.make("codex");
const antigravity = ProviderDriverKind.make("antigravity");

const item = (
  label: string,
  props: {
    readonly instanceId?: string;
    readonly modelSlug?: string;
    readonly driverKind?: typeof codex | typeof antigravity;
  },
) => (
  <div className="flex min-w-36 flex-col items-center gap-2 rounded-lg border border-border bg-card p-3">
    <ProviderInstanceIcon
      driverKind={props.driverKind ?? codex}
      displayName={label}
      instanceId={props.instanceId}
      modelSlug={props.modelSlug}
      showBadge
    />
    <span className="text-xs">{label}</span>
  </div>
);

it("captures icon-only phase two", async () => {
  await page.viewport(1200, 760);
  await using _screen = await render(
    <div className="min-h-screen bg-background p-6 text-foreground">
      <h1 className="mb-1 text-lg font-semibold">研伴图标纯图标化第二阶段</h1>
      <p className="mb-5 text-xs text-muted-foreground">
        图标容器内只有品牌/模型图形；名称仅在图标旁显示。
      </p>
      <h2 className="mb-2 text-sm font-medium">提供方层</h2>
      <div className="mb-6 flex flex-wrap gap-3">
        {item("ChatGPT/Codex（原生）", { instanceId: "codex" })}
        {item("Codex（Magpie）", { instanceId: "magpie-codex" })}
        {item("豆包工作", { instanceId: "magpie-doubao" })}
        {item("CodeArts", { instanceId: "magpie-codearts" })}
        {item("Antigravity", { driverKind: antigravity })}
      </div>
      <h2 className="mb-2 text-sm font-medium">GPT 模型层</h2>
      <div className="flex flex-wrap gap-3">
        {item("GPT-6.2-Sol（原生）", { instanceId: "codex", modelSlug: "gpt-6.2-sol" })}
        {item("GPT-6.2-Sol（Codex Magpie）", {
          instanceId: "magpie-codex",
          modelSlug: "codex/gpt-6.2-sol",
        })}
      </div>
    </div>,
  );
  await expect
    .element(page.getByRole("heading", { name: "研伴图标纯图标化第二阶段" }))
    .toBeVisible();
  await page.screenshot({ path: "__screenshots__/icon-only-phase2.png" });
});
