import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { SidebarProvider } from "../ui/sidebar";
import { SidebarChromeHeader } from "./SidebarChrome";

vi.mock("../../hooks/useSettings", () => ({
  useEnvironmentIdentificationMode: () => "artwork",
}));

vi.mock("../SidebarStageBackdrop", () => ({
  SidebarStageBackdrop: ({ variant }: { readonly variant: string }) => (
    <div data-testid="sidebar-header-backdrop" data-variant={variant} />
  ),
  resolveEnvironmentIdentificationPillLabel: () => null,
  useEnvironmentStageLabel: () => "Beta",
  useSidebarHeaderBackdropVariant: () => "brand",
}));

vi.mock("@tanstack/react-router", async (original) => {
  const actual = await original<typeof import("@tanstack/react-router")>();
  return {
    ...actual,
    Link: ({
      children,
      to,
      ...props
    }: {
      readonly children: React.ReactNode;
      readonly to?: unknown;
    }) => (
      <a href={String(to ?? "/")} {...props}>
        {children}
      </a>
    ),
  };
});

describe("sidebar chrome header", () => {
  it("uses the brand backdrop without top history controls or management icon", async () => {
    await using _screen = await render(
      <SidebarProvider>
        <SidebarChromeHeader isElectron />
      </SidebarProvider>,
    );

    const backdrop = _screen.container.querySelector('[data-testid="sidebar-header-backdrop"]');
    expect(backdrop?.getAttribute("data-variant")).toBe("brand");
    expect(_screen.container.querySelector('a[aria-label="研伴主页"]')).not.toBeNull();
    expect(page.getByRole("button", { name: "Go back" }).elements()).toHaveLength(0);
    expect(page.getByRole("button", { name: "Go forward" }).elements()).toHaveLength(0);
    expect(page.getByRole("button", { name: "专家·技能·连接器" }).elements()).toHaveLength(0);
    expect(_screen.container.querySelector("svg.lucide-bot")).toBeNull();
  });
});
