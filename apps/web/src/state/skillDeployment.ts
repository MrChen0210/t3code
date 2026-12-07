import { WS_METHODS } from "@t3tools/contracts";
import type {
  SkillDeploymentRecordsView,
  SkillDeploymentResult,
  SkillDeploymentTargetsView,
  SkillLibraryDeleteResult,
  SkillLibraryDetailResult,
  SkillUndeployResult,
  SkillUpdateAllResult,
  SkillUpdateCheckResult,
} from "@t3tools/contracts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import type { AtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { Atom } from "effect/reactivity";
import type { AsyncResult } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";

export const skillDeploymentTargetsQuery = createEnvironmentRpcQueryAtomFamily(
  connectionAtomRuntime,
  {
    label: "environment-data:skills:deployment-targets",
    tag: WS_METHODS.skillsDeploymentTargets as never,
    staleTimeMs: 0,
    idleTtlMs: 60_000,
  },
) as unknown as (target: {
  readonly environmentId: string;
  readonly input: Record<string, never>;
}) => Atom.Atom<AsyncResult.AsyncResult<SkillDeploymentTargetsView | null, unknown>>;

export const skillDeploymentRecordsQuery = createEnvironmentRpcQueryAtomFamily(
  connectionAtomRuntime,
  {
    label: "environment-data:skills:deployment-records",
    tag: WS_METHODS.skillsDeploymentRecords as never,
    staleTimeMs: 0,
    idleTtlMs: 60_000,
  },
) as unknown as (target: {
  readonly environmentId: string;
  readonly input: Record<string, never>;
}) => Atom.Atom<AsyncResult.AsyncResult<SkillDeploymentRecordsView | null, unknown>>;

export const skillDeploy = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:skills:deploy",
  tag: WS_METHODS.skillsDeploy as never,
}) as unknown as AtomCommand<
  {
    readonly environmentId: string;
    readonly input: { readonly libraryRecordId: string; readonly targetId: string };
  },
  SkillDeploymentResult,
  unknown
>;

export const skillLibraryDetail = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:skills:library-detail",
  tag: WS_METHODS.skillsLibraryDetail as never,
}) as unknown as AtomCommand<
  { readonly environmentId: string; readonly input: { readonly id: string } },
  SkillLibraryDetailResult,
  unknown
>;

export const skillLibraryDelete = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:skills:library-delete",
  tag: WS_METHODS.skillsLibraryDelete as never,
}) as unknown as AtomCommand<
  { readonly environmentId: string; readonly input: { readonly id: string } },
  SkillLibraryDeleteResult,
  unknown
>;

export const skillUndeploy = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:skills:undeploy",
  tag: WS_METHODS.skillsUndeploy as never,
}) as unknown as AtomCommand<
  { readonly environmentId: string; readonly input: { readonly deploymentId: string } },
  SkillUndeployResult,
  unknown
>;

export const skillLibraryCheckUpdates = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:skills:library-check-updates",
  tag: WS_METHODS.skillsLibraryCheckUpdates as never,
}) as unknown as AtomCommand<
  { readonly environmentId: string; readonly input: Record<string, never> },
  SkillUpdateCheckResult,
  unknown
>;

export const skillLibraryUpdateAll = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:skills:library-update-all",
  tag: WS_METHODS.skillsLibraryUpdateAll as never,
}) as unknown as AtomCommand<
  { readonly environmentId: string; readonly input: Record<string, never> },
  SkillUpdateAllResult,
  unknown
>;
