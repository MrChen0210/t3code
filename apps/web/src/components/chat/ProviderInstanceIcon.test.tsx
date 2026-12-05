import { ProviderDriverKind } from "@t3tools/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vite-plus/test";

import { ProviderInstanceIcon } from "./ProviderInstanceIcon";

const codex = ProviderDriverKind.make("codex");

const render = (props: { instanceId?: string; modelSlug?: string; displayName?: string }): string =>
  renderToStaticMarkup(
    <ProviderInstanceIcon
      driverKind={codex}
      displayName={props.displayName ?? "Provider"}
      instanceId={props.instanceId}
      modelSlug={props.modelSlug}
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

  it("keeps ChatGPT/Codex on its own icon", () => {
    const html = render({ instanceId: "codex", displayName: "ChatGPT/Codex" });
    // No brand-glyph override: it renders the built-in OpenAI/Codex mark instead.
    expect(html).not.toContain("data-icon-brand");
    expect(html).toContain("<svg");
  });

  it("uses the model family icon inside a provider row", () => {
    expect(render({ instanceId: "codex", modelSlug: "glm-4.6" })).toContain(
      'data-icon-brand="glm"',
    );
  });

  it("falls back to the upstream provider for an unknown model, never the carrier", () => {
    const html = render({ instanceId: "magpie-codearts", modelSlug: "brand-new-unknown" });
    expect(html).toContain('data-icon-brand="codearts"');
    expect(html).not.toContain("data-provider-package-icon");
  });
});
