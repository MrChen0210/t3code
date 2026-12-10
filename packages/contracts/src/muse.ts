import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";

/** A failure category a person can act on, instead of a generic listener error. */
export const MuseControllerFailureKind = Schema.Literals([
  /** The bound address did not answer the controller's own health probe. */
  "notReached",
  /** The request reached the server but its Ed25519 signature was missing or invalid. */
  "signature",
  /** Another process owns the configured port. */
  "portInUse",
  /** The Tailscale address changed and the listener was rebound. */
  "addressChanged",
  /** The controller could not bind its listener for another reason. */
  "binding",
  /** A request reached the controller and was rejected. */
  "request",
  /** The controller failed while handling a request. */
  "internal",
]);
export type MuseControllerFailureKind = typeof MuseControllerFailureKind.Type;

/** A thread as the Muse controller lists it, including archived and deleted rows. */
export const MuseThreadSummary = Schema.Struct({
  threadId: Schema.String,
  projectId: Schema.String,
  projectTitle: Schema.String,
  title: Schema.String,
  modelSelection: Schema.NullOr(ModelSelection),
  /** The latest run's status, or "idle" when the thread has never run. */
  runStatus: Schema.String,
  visible: Schema.Boolean,
  archivedAt: Schema.NullOr(Schema.String),
  deletedAt: Schema.NullOr(Schema.String),
  lastActivityAt: Schema.String,
});
export type MuseThreadSummary = typeof MuseThreadSummary.Type;

export const MuseProjectSummary = Schema.Struct({
  projectId: Schema.String,
  title: Schema.String,
  workspaceRoot: Schema.String,
});
export type MuseProjectSummary = typeof MuseProjectSummary.Type;

export const MuseThreadListResult = Schema.Struct({
  projects: Schema.Array(MuseProjectSummary),
  threads: Schema.Array(MuseThreadSummary),
});
export type MuseThreadListResult = typeof MuseThreadListResult.Type;

/**
 * A window as the Muse controller lists it: a thread plus whether it is the one the user
 * most recently opened. `lastOpenedAt` is null when the user never opened it on this server.
 */
export const MuseWindowSummary = MuseThreadSummary.mapFields(
  Struct.assign({
    current: Schema.Boolean,
    lastOpenedAt: Schema.NullOr(Schema.String),
  }),
  { unsafePreserveChecks: true },
);
export type MuseWindowSummary = typeof MuseWindowSummary.Type;

export const MuseWindowListResult = Schema.Struct({
  projects: Schema.Array(MuseProjectSummary),
  windows: Schema.Array(MuseWindowSummary),
  /** The window the user most recently opened, or null when none is known. */
  currentWindowId: Schema.NullOr(Schema.String),
});
export type MuseWindowListResult = typeof MuseWindowListResult.Type;

export const MuseCurrentWindowResult = Schema.Struct({
  window: Schema.NullOr(MuseWindowSummary),
});
export type MuseCurrentWindowResult = typeof MuseCurrentWindowResult.Type;

export const MuseActivityAction = Schema.Literals([
  "thread.create",
  "thread.delete",
  "thread.archive",
  "thread.unarchive",
  "thread.restore",
  "thread.rename",
  "thread.message",
  "thread.switch-model",
  "thread.interrupt",
]);
export type MuseActivityAction = typeof MuseActivityAction.Type;

export const MuseActivitySource = Schema.Literals(["user", "muse"]);
export type MuseActivitySource = typeof MuseActivitySource.Type;

/** A metadata-only operation record. Message text, prompts and secrets are never included. */
export const MuseActivityEntry = Schema.Struct({
  id: Schema.String,
  at: Schema.String,
  threadId: Schema.String,
  threadTitle: Schema.String,
  projectId: Schema.String,
  action: MuseActivityAction,
  source: MuseActivitySource,
  modelSelection: Schema.optional(ModelSelection),
  detail: Schema.optional(Schema.String),
});
export type MuseActivityEntry = typeof MuseActivityEntry.Type;

export const MuseActivityResult = Schema.Struct({
  entries: Schema.Array(MuseActivityEntry),
});
export type MuseActivityResult = typeof MuseActivityResult.Type;

/**
 * The Muse controller is a private HTTP entrypoint that lets the cloud Muse personal
 * assistant drive T3 Code. It never appears as a provider and never runs models itself.
 * Status carries only non-sensitive fields: no cookie, token, key or full config.
 */
export const MuseControllerStatus = Schema.Struct({
  enabled: Schema.Boolean,
  listening: Schema.Boolean,
  port: Schema.Number,
  /** The bound Tailscale (100.64.0.0/10) IPv4 address, present only while listening. */
  address: Schema.optional(Schema.String),
  publicKeyFingerprint: Schema.String,
  /** ISO timestamp of the most recent controller request, if any this session. */
  lastCallAt: Schema.optional(Schema.String),
  /** ISO timestamp of the most recent successful signed controller request. */
  lastSuccessAt: Schema.optional(Schema.String),
  /** ISO timestamp of the most recent failed controller request or health check. */
  lastFailureAt: Schema.optional(Schema.String),
  lastFailureKind: Schema.optional(MuseControllerFailureKind),
  lastFailureMessage: Schema.optional(Schema.String),
  /** Result of the controller's own loopback health probe; absent before the first check. */
  reachable: Schema.optional(Schema.Boolean),
  healthCheckedAt: Schema.optional(Schema.String),
  healthError: Schema.optional(Schema.String),
  /** ISO timestamp of a successful rebind after a failed health check. */
  recoveredAt: Schema.optional(Schema.String),
  /** Set when the bound Tailscale address changed and was rebound automatically. */
  addressChangedFrom: Schema.optional(Schema.String),
  /** Set when the configured port changed; Muse must target the new port. */
  portChangedFrom: Schema.optional(Schema.Number),
  /** Why the listener could not start, such as a missing Tailscale address. */
  error: Schema.optional(Schema.String),
});
export type MuseControllerStatus = typeof MuseControllerStatus.Type;

/**
 * The Ed25519 public key (`x` coordinate) may be rotated; the port may be changed. Neither is
 * secret. Enabling never persists: every process start requires an explicit enable again.
 */
export const MuseConfigureInput = Schema.Struct({
  enabled: Schema.Boolean,
  port: Schema.optional(Schema.Number),
  publicKeyX: Schema.optional(TrimmedNonEmptyString),
});
export type MuseConfigureInput = typeof MuseConfigureInput.Type;

export class MuseControllerError extends Schema.TaggedError<MuseControllerError>()(
  "MuseControllerError",
  {
    operation: Schema.String,
    detail: Schema.String,
    hint: Schema.optional(Schema.String),
  },
) {
  override get message(): string {
    return this.detail;
  }
}
