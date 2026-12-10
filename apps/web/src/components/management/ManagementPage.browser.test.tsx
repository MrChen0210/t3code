import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { act, render } from "../../../test/render";
import { ManagementPage } from "./ManagementPage";

const expertState = {
  catalog: { experts: [], teams: [], recent: [] },
  selection: null,
  loading: false,
  error: null,
  refresh: vi.fn(),
  select: vi.fn(async () => true),
  clear: vi.fn(async () => true),
};

it("shows the four management tabs and the honest empty expert state", async () => {
  await using _screen = await render(
    <ManagementPage
      open
      initialTab="experts"
      onOpenChange={vi.fn()}
      environmentId={"env" as never}
      projectId={null}
      threadId={null}
      threadOverrides={undefined}
      onSetThreadToolOverrides={undefined}
      expertState={expertState as never}
      skills={[]}
      recommendedConnectorIds={[]}
    />,
  );
  for (const label of ["专家", "技能", "连接器", "管理技能"]) {
    await expect.element(page.getByRole("tab", { name: label })).toBeVisible();
  }
  await expect.element(page.getByPlaceholder("搜索专家")).toBeVisible();
  await expect.element(page.getByRole("button", { name: /我的专家/ })).toBeVisible();
  await expect.element(page.getByText("暂无专家数据")).toBeVisible();
});

function pageProps(overrides: Record<string, unknown> = {}) {
  return {
    open: true,
    initialTab: "experts" as const,
    onOpenChange: vi.fn(),
    environmentId: "env" as never,
    projectId: null,
    threadId: null,
    threadOverrides: undefined,
    onSetThreadToolOverrides: undefined,
    expertState: expertState as never,
    skills: [],
    recommendedConnectorIds: [],
    ...overrides,
  };
}

it("drags the management window without closing it", async () => {
  const onOpenChange = vi.fn();
  await using _screen = await render(<ManagementPage {...pageProps({ onOpenChange })} />);
  const windowElement = page.getByRole("dialog").element() as HTMLElement;
  const handle = windowElement.querySelector<HTMLElement>("[data-floating-window-drag]");
  expect(handle).not.toBeNull();
  const before = windowElement.getBoundingClientRect();
  const pointer = { bubbles: true, pointerId: 1, button: 0 };
  using _capture = vi.spyOn(handle!, "setPointerCapture").mockImplementation(() => {});
  await act(() => {
    handle!.dispatchEvent(
      new PointerEvent("pointerdown", { ...pointer, clientX: 200, clientY: 100 }),
    );
    handle!.dispatchEvent(
      new PointerEvent("pointermove", { ...pointer, clientX: 260, clientY: 140 }),
    );
  });
  await vi.waitFor(() => {
    const after = windowElement.getBoundingClientRect();
    expect(after.left).toBeCloseTo(before.left + 60, 0);
    expect(after.top).toBeCloseTo(before.top + 40, 0);
  });
  await act(() =>
    handle!.dispatchEvent(
      new PointerEvent("pointerup", { ...pointer, clientX: 260, clientY: 140 }),
    ),
  );
  expect(onOpenChange).not.toHaveBeenCalled();
});

it("keeps every management window open and raises the one clicked", async () => {
  function StackHarness() {
    const [zIndex, setZIndex] = useState({ first: 60, second: 61 });
    const raise = (window: "first" | "second") =>
      setZIndex((current) => ({
        ...current,
        [window]: Math.max(current.first, current.second) + 1,
      }));
    return (
      <>
        <ManagementPage
          {...pageProps({
            initialTab: "experts",
            zIndex: zIndex.first,
            onFocus: () => raise("first"),
          })}
        />
        <ManagementPage
          {...pageProps({
            initialTab: "skills",
            zIndex: zIndex.second,
            onFocus: () => raise("second"),
          })}
        />
      </>
    );
  }

  await using _screen = await render(<StackHarness />);
  const windows = page.getByRole("dialog").elements() as HTMLElement[];
  expect(windows).toHaveLength(2);
  expect(windows[0]!.parentElement!.style.zIndex).toBe("60");
  expect(windows[1]!.parentElement!.style.zIndex).toBe("61");

  windows[0]!.dispatchEvent(
    new PointerEvent("pointerdown", { bubbles: true, pointerId: 1, button: 0 }),
  );
  await vi.waitFor(() => expect(windows[0]!.parentElement!.style.zIndex).toBe("62"));
  windows[1]!.dispatchEvent(
    new PointerEvent("pointerdown", { bubbles: true, pointerId: 2, button: 0 }),
  );
  await vi.waitFor(() => expect(windows[1]!.parentElement!.style.zIndex).toBe("63"));
  expect(page.getByRole("dialog").elements()).toHaveLength(2);
});

it("keeps the window open when the page behind is clicked", async () => {
  await page.viewport(1600, 1000);
  const onOpenChange = vi.fn();
  await using _screen = await render(
    <>
      <button type="button" aria-label="behind page">
        behind
      </button>
      <ManagementPage {...pageProps({ onOpenChange })} />
    </>,
  );
  await userEvent.click(page.getByRole("button", { name: "behind page" }));
  expect(onOpenChange).not.toHaveBeenCalled();
  await expect.element(page.getByRole("dialog")).toBeVisible();
});
