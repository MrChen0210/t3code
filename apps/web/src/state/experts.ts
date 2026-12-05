import { WS_METHODS } from "@t3tools/contracts";
import type {
  EnvironmentId,
  Expert,
  ExpertRecentEntry,
  ExpertSelection,
  ExpertTeam,
} from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";
import type { AsyncResult } from "effect/reactivity";
import type { AtomCommand } from "@t3tools/client-runtime/state/runtime";

export interface ExpertCatalogData {
  readonly experts: ReadonlyArray<Expert>;
  readonly teams: ReadonlyArray<ExpertTeam>;
  readonly recent: ReadonlyArray<ExpertRecentEntry>;
}
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
} from "@t3tools/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../connection/runtime";

export const expertCatalogQuery = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:experts:catalog",
  tag: WS_METHODS.expertsList as never,
  staleTimeMs: 0,
  idleTtlMs: 5 * 60_000,
}) as unknown as (target: {
  readonly environmentId: EnvironmentId;
  readonly input: Record<string, never>;
}) => Atom.Atom<AsyncResult.AsyncResult<ExpertCatalogData | null, unknown>>;

export const expertTaskSelectionQuery = createEnvironmentRpcQueryAtomFamily(connectionAtomRuntime, {
  label: "environment-data:experts:task-selection",
  tag: WS_METHODS.expertsGetTaskSelection as never,
  staleTimeMs: 0,
  idleTtlMs: 5 * 60_000,
}) as unknown as (target: {
  readonly environmentId: EnvironmentId;
  readonly input: { readonly taskId: string };
}) => Atom.Atom<AsyncResult.AsyncResult<ExpertSelection | null, unknown>>;

export const expertSetTaskSelection = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:experts:set-task-selection",
  tag: WS_METHODS.expertsSetTaskSelection as never,
}) as unknown as AtomCommand<
  {
    readonly environmentId: EnvironmentId;
    readonly input: { readonly taskId: string; readonly selection: ExpertSelection };
  },
  { readonly ok: boolean; readonly error?: string },
  unknown
>;

export const expertClearTaskSelection = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:experts:clear-task-selection",
  tag: WS_METHODS.expertsClearTaskSelection as never,
}) as unknown as AtomCommand<
  {
    readonly environmentId: EnvironmentId;
    readonly input: { readonly taskId: string };
  },
  { readonly ok: boolean; readonly error?: string },
  unknown
>;

export const expertCreateExpert = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:experts:create-expert",
  tag: WS_METHODS.expertsCreateExpert as never,
}) as unknown as AtomCommand<
  {
    readonly environmentId: EnvironmentId;
    readonly input: { readonly expert: Expert };
  },
  { readonly ok: boolean; readonly error?: string },
  unknown
>;

export const expertUpdateExpert = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:experts:update-expert",
  tag: WS_METHODS.expertsUpdateExpert as never,
}) as unknown as AtomCommand<
  {
    readonly environmentId: EnvironmentId;
    readonly input: { readonly expert: Expert };
  },
  { readonly ok: boolean; readonly error?: string },
  unknown
>;

export const expertDeleteExpert = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:experts:delete-expert",
  tag: WS_METHODS.expertsDeleteExpert as never,
}) as unknown as AtomCommand<
  {
    readonly environmentId: EnvironmentId;
    readonly input: { readonly id: string };
  },
  { readonly ok: boolean; readonly error?: string },
  unknown
>;

export const expertCreateTeam = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:experts:create-team",
  tag: WS_METHODS.expertsCreateTeam as never,
}) as unknown as AtomCommand<
  {
    readonly environmentId: EnvironmentId;
    readonly input: { readonly team: ExpertTeam };
  },
  { readonly ok: boolean; readonly error?: string },
  unknown
>;

export const expertUpdateTeam = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:experts:update-team",
  tag: WS_METHODS.expertsUpdateTeam as never,
}) as unknown as AtomCommand<
  {
    readonly environmentId: EnvironmentId;
    readonly input: { readonly team: ExpertTeam };
  },
  { readonly ok: boolean; readonly error?: string },
  unknown
>;

export const expertDeleteTeam = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "environment-data:experts:delete-team",
  tag: WS_METHODS.expertsDeleteTeam as never,
}) as unknown as AtomCommand<
  {
    readonly environmentId: EnvironmentId;
    readonly input: { readonly id: string };
  },
  { readonly ok: boolean; readonly error?: string },
  unknown
>;
