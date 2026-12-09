import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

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
