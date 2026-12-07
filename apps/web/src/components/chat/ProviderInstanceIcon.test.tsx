import { ProviderDriverKind } from "@t3tools/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { ProviderInstanceIcon } from "./ProviderInstanceIcon";

const codex = ProviderDriverKind.make("codex");

const render = (props: {
  instanceId?: string;
  modelSlug?: string;
  displayName?: string;
  driver?: string;
  compact?: boolean;
  showBadge?: boolean;
  accentColor?: string;
}): string =>
  renderToStaticMarkup(
    <ProviderInstanceIcon
      driverKind={props.driver === undefined ? codex : ProviderDriverKind.make(props.driver)}
      size={props.compact ? "compact" : "default"}
      displayName={props.displayName ?? "Provider"}
      instanceId={props.instanceId}
      modelSlug={props.modelSlug}
      showBadge={props.showBadge ?? false}
      accentColor={props.accentColor}
    />,
  );

describe("ProviderInstanceIcon brand identity", () => {
  it("shows the CodeArts logo, not the Codex carrier, for a Magpie CodeArts instance", () => {
    const html = render({ instanceId: "magpie-codearts", displayName: "CodeArts（Magpie）" });
    expect(html).toContain('data-icon-brand="codearts"');
    expect(html).not.toContain("data-provider-package-icon");
  });

  it("shows the Doubao logo for a Magpie 豆包工作 instance", () => {
    const html = render({ instanceId: "magpie-doubao", displayName: "豆包工作（Magpie）" });
    expect(html).toContain('data-icon-brand="doubao"');
    expect(html).not.toContain("data-provider-package-icon");
  });

  it.each([
    { driver: "claudeAgent" },
    { driver: "antigravity" },
    { driver: "codex", instanceId: "codex" },
    { driver: "codex", instanceId: "codex", modelSlug: "gpt-6.2-sol" },
    { driver: "codex", instanceId: "codex_local" },
    { instanceId: "magpie-codex" },
    { instanceId: "magpie-codex", modelSlug: "codex/gpt-6.2-sol" },
    { instanceId: "magpie-codearts" },
    { instanceId: "magpie-doubao", modelSlug: "doubao/qwen4-max" },
    { instanceId: "magpie-unknown" },
    { driver: "openaiCompatible" },
    { driver: "unknown-provider" },
  ])("renders a graphic-only icon for %j even when a badge is requested", (identity) => {
    const html = render({
      ...identity,
      displayName: "Test Badge",
      showBadge: true,
      accentColor: "#123456",
    });
    expect(html).toMatch(/<(svg|img)\b/);
    expect(html.replace(/<[^>]+>/g, "")).toBe("");
    expect(html).not.toContain("rounded-full");
  });

  it("removes the native Codex badge from provider and model icons", () => {
    for (const modelSlug of [undefined, "gpt-6.2-sol"]) {
      const html = render({
        instanceId: "codex_62053a26-af9b-4ae4-a7d2-e6621ddb6e1e",
        displayName: "Native Codex",
        showBadge: true,
        accentColor: "#123456",
        ...(modelSlug === undefined ? {} : { modelSlug }),
      });
      expect(html).not.toContain(">NC</span>");
      expect(html).not.toContain("rounded-full");
      expect(html.replace(/<[^>]+>/g, "")).toBe("");
    }
  });

  it("keeps ChatGPT/Codex on its own icon", () => {
    const html = render({ instanceId: "codex", displayName: "ChatGPT/Codex" });
    // No brand-glyph override: it renders the built-in OpenAI/Codex mark instead.
    expect(html).not.toContain("data-icon-brand");
    expect(html).toContain("<svg");
  });

  it("uses the model family icon inside a provider row", () => {
    expect(render({ instanceId: "magpie-codearts", modelSlug: "glm-4.6" })).toContain(
      'data-icon-brand="glm"',
    );
  });

  it("keeps the original native icon for custom or unknown native models", () => {
    expect(render({ instanceId: "codex", modelSlug: "deepseek-v3" })).toBe(
      render({ instanceId: "codex" }),
    );
  });

  it.each(["claudeAgent", "antigravity"])(
    "reuses the original %s provider markup and compact sizing",
    (driver) => {
      expect(render({ instanceId: "magpie-" + driver, compact: true })).toBe(
        render({ driver, compact: true }),
      );
    },
  );

  it.each(["magpie", "magpie-new-supplier", "magpie-awsquick"])(
    "renders %s with a neutral provider icon",
    (instanceId) => {
      expect(render({ instanceId })).toContain("data-icon-brand");
      expect(render({ instanceId })).not.toBe(render({ instanceId: "codex" }));
    },
  );

  it("uses a neutral unknown glyph for an unknown model, never the provider or carrier", () => {
    const html = render({ instanceId: "magpie-codearts", modelSlug: "brand-new-unknown" });
    expect(html).toContain('data-icon-brand="unknown"');
    expect(html).not.toContain("data-provider-package-icon");
    expect(html).not.toContain('data-icon-brand="codearts"');
  });

  it("renders CodeArts at the provider layer and its model families at the model layer", () => {
    const provider = render({ instanceId: "magpie-codearts", displayName: "CodeArts（Magpie）" });
    expect(provider).toContain('data-icon-brand="codearts"');
    const cases: Array<readonly [string, string]> = [
      ["codearts/deepseek-v4.1-flash-1017", "deepseek"],
      ["codearts/glm-5.3-flash", "glm"],
      ["codearts/kimi-k3", "kimi"],
      ["codearts/qwen4-max", "qwen"],
      ["codearts/mimo-v2-6-pro", "mimo"],
    ];
    for (const [slug, brand] of cases) {
      const html = render({ instanceId: "magpie-codearts", modelSlug: slug });
      expect(html, slug).toContain('data-icon-brand="' + brand + '"');
      expect(html, slug).not.toContain('data-icon-brand="codearts"');
    }
  });

  it("renders native Codex and Codex（Magpie）with the same original mark", () => {
    const native = render({ instanceId: "codex", displayName: "ChatGPT/Codex" });
    const magpie = render({ instanceId: "magpie-codex", displayName: "Codex（Magpie）" });
    expect(native).toContain("<svg");
    expect(magpie).toBe(native);
    expect(native).not.toContain("data-icon-brand");
  });
});
