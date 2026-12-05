import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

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
