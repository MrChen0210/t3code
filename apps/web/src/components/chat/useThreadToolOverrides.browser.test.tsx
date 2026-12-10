import { ThreadId, type ThreadToolOverrides } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { useState } from "react";

import { render } from "../../../test/render";
import { useThreadToolOverrides } from "./useThreadToolOverrides";

function Harness({
  onSet,
  seconds,
}: {
  readonly onSet: (next: ThreadToolOverrides) => Promise<boolean>;
  readonly seconds: "two-different" | "same-twice";
}) {
  const [clicks, setClicks] = useState(0);
  const writer = useThreadToolOverrides({
    threadId: ThreadId.make("thread"),
    threadOverrides: undefined,
    onSetThreadToolOverrides: onSet,
  });
  return (
    <button
      type="button"
      onClick={() => {
        setClicks((value) => value + 1);
        if (seconds === "two-different") {
          void writer.setOne("skills", "alpha", true, false);
          void writer.setOne("skills", "beta", true, false);
        } else {
          void writer.setOne("skills", "alpha", true, false);
          void writer.setOne("skills", "alpha", false, false);
        }
      }}
    >
      toggle {clicks}
    </button>
  );
}

it("does not lose a rapid second switch while the first write is in flight", async () => {
  const calls: ThreadToolOverrides[] = [];
  let releaseFirst: (() => void) | undefined;
  const firstWrite = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  const onSet = vi.fn(async (next: ThreadToolOverrides) => {
    calls.push(next);
    if (calls.length === 1) await firstWrite;
    return true;
  });

  await using _screen = await render(<Harness onSet={onSet} seconds="two-different" />);
  await userEvent.click(page.getByRole("button", { name: /toggle/ }));
  await vi.waitFor(() => expect(onSet).toHaveBeenCalledTimes(1));
  releaseFirst?.();
  await vi.waitFor(() => expect(onSet).toHaveBeenCalledTimes(2));

  expect(calls).toEqual([{ skills: { alpha: true } }, { skills: { alpha: true, beta: true } }]);
});

it("returns to the inherited state when the same switch is clicked twice quickly", async () => {
  const calls: ThreadToolOverrides[] = [];
  const onSet = vi.fn(async (next: ThreadToolOverrides) => {
    calls.push(next);
    return true;
  });

  await using _screen = await render(<Harness onSet={onSet} seconds="same-twice" />);
  await userEvent.click(page.getByRole("button", { name: /toggle/ }));
  await vi.waitFor(() => expect(onSet).toHaveBeenCalledTimes(2));

  expect(calls).toEqual([{ skills: { alpha: true } }, {}]);
});
