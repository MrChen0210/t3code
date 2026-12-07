import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({
  View: (props: { readonly children?: ReactNode }) => <div>{props.children}</div>,
}));
vi.mock("react-native-svg", () => ({
  Svg: (props: {
    readonly children?: ReactNode;
    readonly width: number;
    readonly viewBox: string;
  }) => (
    <svg width={props.width} viewBox={props.viewBox}>
      {props.children}
    </svg>
  ),
  Path: (props: { readonly d: string }) => <path d={props.d} />,
}));
vi.mock("expo-image", () => ({ Image: () => null }));
vi.mock("./ui/AppText", () => ({
  AppText: (props: { readonly children?: ReactNode }) => <span>{props.children}</span>,
}));
vi.mock("../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "light" }),
}));
vi.mock("./BrandGlyph", () => ({
  mobileBrandGlyph: (brand: string) => <svg data-brand={brand} />,
}));

import { ProviderInstanceIcon } from "./ProviderIcon";

it.each([
  [{ provider: "codex", instanceId: "codex_local" }, null, false],
  [{ provider: "codex", instanceId: "codex", modelSlug: "gpt-6.2-sol" }, null, false],
  [{ provider: "codex", instanceId: "magpie-codex", modelSlug: "codex/gpt-6.2-sol" }, null, false],
  [{ provider: "codex", instanceId: "magpie-codearts" }, "codearts", false],
  [
    { provider: "codex", instanceId: "magpie-codearts", modelSlug: "codearts/deepseek-v4" },
    "deepseek",
    false,
  ],
  [{ provider: "codex", instanceId: "magpie-doubao" }, "doubao", false],
  [
    { provider: "codex", instanceId: "magpie-doubao", modelSlug: "doubao/qwen4-max" },
    "qwen",
    false,
  ],
  [{ provider: "unknown-provider" }, "unknown", false],
] as const)("renders the Android provider or model graphic for %j", (identity, brand, badge) => {
  const html = renderToStaticMarkup(
    <ProviderInstanceIcon {...identity} displayName="Test Badge" size={16} showBadge />,
  );
  expect(html).toContain("<svg");
  expect(html.replace(/<[^>]+>/g, "")).toBe(badge ? "TB" : "");
  if (brand) expect(html).toContain('data-brand="' + brand + '"');
  else expect(html).toContain('viewBox="100 100 411 411"');
});
