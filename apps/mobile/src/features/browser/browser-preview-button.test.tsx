import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { initializeGT } from "gt-react-native/testing";
import { afterAll, beforeAll, expect, it, vi } from "vite-plus/test";

import { BrowserPreviewButton } from "./browser-preview-button";

vi.mock("react-native", () => ({
  Pressable: ({ children }: { children?: ReactNode }) => <>{children}</>,
  View: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));

// The app ships English (source) and Simplified Chinese; render the English source here.
beforeAll(() => initializeGT());
afterAll(() => initializeGT());

it.each([
  [1, "One tab open"],
  [21, "21 tabs open"],
  [22, "22 tabs open"],
])("labels %i open tabs in the expanded pill", (count, label) => {
  expect(
    renderToStaticMarkup(<BrowserPreviewButton count={count} compact={false} onPress={() => {}} />),
  ).toBe(label);
});
