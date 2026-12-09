import { WS_METHODS } from "@t3tools/contracts";
import type {
  SkillExistingImportInput,
  SkillExistingImportResult,
  SkillExistingScanInput,
  SkillCreateInput,
  SkillCreateResult,
  SkillExistingScanResult,
  SkillInstallSource,
  SkillLibraryImportResult,
  SkillLibraryInstallInput,
  SkillLibraryInstallResult,
  SkillLibraryScanResult,
  SkillLibraryView,
  SkillMarketResult,
  SkillMarketTab,
} from "@t3tools/contracts";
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

export const skillLibraryCreate = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:skills:library-create",
  tag: WS_METHODS.skillsLibraryCreate as never,
}) as unknown as AtomCommand<
  { readonly environmentId: string; readonly input: SkillCreateInput },
  SkillCreateResult,
  unknown
>;

export const skillLibraryScan = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:skills:library-scan",
  tag: WS_METHODS.skillsLibraryScan as never,
}) as unknown as AtomCommand<
  { readonly environmentId: string; readonly input: { readonly source: SkillInstallSource } },
  SkillLibraryScanResult,
  unknown
>;

export const skillLibraryInstall = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:skills:library-install",
  tag: WS_METHODS.skillsLibraryInstall as never,
}) as unknown as AtomCommand<
  {
    readonly environmentId: string;
    readonly input: SkillLibraryInstallInput;
  },
  SkillLibraryInstallResult,
  unknown
>;

export const skillLibraryScanExisting = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:skills:library-scan-existing",
  tag: WS_METHODS.skillsLibraryScanExisting as never,
}) as unknown as AtomCommand<
  { readonly environmentId: string; readonly input: SkillExistingScanInput },
  SkillExistingScanResult,
  unknown
>;

export const skillLibraryImportExisting = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:skills:library-import-existing",
  tag: WS_METHODS.skillsLibraryImportExisting as never,
}) as unknown as AtomCommand<
  { readonly environmentId: string; readonly input: SkillExistingImportInput },
  SkillExistingImportResult,
  unknown
>;

export const skillMarketList = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:skills:market-list",
  tag: WS_METHODS.skillsMarketList as never,
}) as unknown as AtomCommand<
  {
    readonly environmentId: string;
    readonly input: {
      readonly tab: SkillMarketTab;
      readonly query?: string;
      readonly source?: string;
    };
  },
  SkillMarketResult,
  unknown
>;
