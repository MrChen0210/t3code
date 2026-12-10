import type { ThreadToolOverrides } from "@t3tools/contracts";
import { useLayoutEffect, useRef } from "react";
import {
  withThreadToolOverride,
  withThreadToolOverrides,
  type ThreadToolOverrideEntry,
} from "@t3tools/shared/agentTools";

import { useStableCallback } from "../../hooks/useStableCallback";

/**
 * Serializes thread override writes and applies each click to the latest value.
 * The settings command replaces the whole override object, so two handlers that
 * both start from the render snapshot would otherwise overwrite each other.
 */
export function useThreadToolOverrides({
  threadId,
  threadOverrides,
  draftMode = false,
  onSetThreadToolOverrides,
}: {
  readonly threadId: string | null | undefined;
  readonly threadOverrides: ThreadToolOverrides | undefined;
  readonly draftMode?: boolean | undefined;
  readonly onSetThreadToolOverrides?: ((next: ThreadToolOverrides) => Promise<boolean>) | undefined;
}) {
  const latestRef = useRef<ThreadToolOverrides | undefined>(threadOverrides);
  const pendingWritesRef = useRef(0);
  const queueRef = useRef<Promise<unknown>>(Promise.resolve());

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the queued writer's base in step with the latest server value between writes.
  useLayoutEffect(() => {
    // Ignore stale server echoes while a queued write is still in flight.
    if (pendingWritesRef.current === 0) latestRef.current = threadOverrides;
  }, [threadOverrides]);

  const write = useStableCallback(async (next: ThreadToolOverrides): Promise<boolean> => {
    if (!onSetThreadToolOverrides || (!threadId && !draftMode)) return false;
    const previous = latestRef.current;
    latestRef.current = next;
    if (draftMode) return onSetThreadToolOverrides(next);

    const hadPendingWrite = pendingWritesRef.current > 0;
    pendingWritesRef.current += 1;
    const writePromise = hadPendingWrite
      ? queueRef.current.then(() => onSetThreadToolOverrides(next))
      : onSetThreadToolOverrides(next);
    queueRef.current = writePromise.catch(() => undefined);
    try {
      const saved = await writePromise;
      if (!saved && latestRef.current === next) latestRef.current = previous;
      return saved;
    } finally {
      pendingWritesRef.current -= 1;
    }
  });

  const setOne = useStableCallback(
    (kind: keyof ThreadToolOverrides, name: string, on: boolean, settingsEnabled: boolean) =>
      write(withThreadToolOverride(latestRef.current, kind, name, on, settingsEnabled)),
  );

  const setMany = useStableCallback(
    (kind: keyof ThreadToolOverrides, entries: ReadonlyArray<ThreadToolOverrideEntry>) =>
      write(withThreadToolOverrides(latestRef.current, kind, entries) ?? {}),
  );

  return { setOne, setMany };
}
