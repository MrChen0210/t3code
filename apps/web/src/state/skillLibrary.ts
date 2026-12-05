import { WS_METHODS } from "@t3tools/contracts";
import type { SkillLibraryImportResult, SkillLibraryView } from "@t3tools/contracts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import type { AtomCommand } from "@t3tools/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../connection/runtime";

export const skillLibraryQuery = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:skills:library",
  tag: WS_METHODS.skillsLibraryList as never,
  staleTimeMs: 0,
  idleTtlMs: 60_000,
}) as unknown as (target: {
  readonly environmentId: string;
  readonly input: Record<string, never>;
}) => import("effect/reactivity").Atom.Atom<
  import("effect/reactivity").AsyncResult.AsyncResult<SkillLibraryView | null, unknown>
>;

export const skillLibraryImport = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:skills:library-import",
  tag: WS_METHODS.skillsLibraryImport as never,
}) as unknown as AtomCommand<
  { readonly environmentId: string; readonly input: { readonly sourcePath: string } },
  SkillLibraryImportResult,
  unknown
>;
