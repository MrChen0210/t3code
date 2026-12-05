import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

export const DouyinInstallState = Schema.Literals([
  "notInstalled",
  "installing",
  "installed",
  "installFailed",
]);
export type DouyinInstallState = typeof DouyinInstallState.Type;

export const DouyinLoginState = Schema.Literals([
  "signedOut",
  "waitingForScan",
  "signedIn",
  "expired",
  "failed",
]);
export type DouyinLoginState = typeof DouyinLoginState.Type;

export const DouyinStatus = Schema.Struct({
  install: DouyinInstallState,
  login: DouyinLoginState,
  cliVersion: Schema.optional(Schema.String),
  cliPath: Schema.optional(Schema.String),
  skillPath: Schema.optional(Schema.String),
  accountId: Schema.optional(Schema.String),
  expiresAt: Schema.optional(Schema.String),
  message: Schema.optional(Schema.String),
  installLog: Schema.Array(Schema.String),
});
export type DouyinStatus = typeof DouyinStatus.Type;

export const DouyinVisibility = Schema.Literals(["public", "private", "friends"]);
export type DouyinVisibility = typeof DouyinVisibility.Type;

export const DouyinDeclaration = Schema.Literals([
  "aiGenerated",
  "marketing",
  "repost",
  "fictional",
  "personalView",
]);
export type DouyinDeclaration = typeof DouyinDeclaration.Type;

export const DouyinDraftInput = Schema.Struct({
  videoPath: TrimmedNonEmptyString,
  coverPath: Schema.optional(TrimmedNonEmptyString),
  title: TrimmedNonEmptyString,
  description: Schema.optional(Schema.String),
  topics: Schema.Array(Schema.String),
  visibility: DouyinVisibility,
  declarations: Schema.Array(DouyinDeclaration),
  rightsConfirmed: Schema.Boolean,
  complianceAccepted: Schema.Boolean,
});
export type DouyinDraftInput = typeof DouyinDraftInput.Type;

export const DouyinUploadResult = Schema.Struct({
  draftId: TrimmedNonEmptyString,
  state: Schema.Literals(["uploaded", "unknown"]),
  videoId: Schema.optional(Schema.String),
  coverImageId: Schema.optional(Schema.String),
  videoHash: Schema.optional(Schema.String),
  videoBytes: Schema.optional(Schema.Int),
  message: Schema.optional(Schema.String),
});
export type DouyinUploadResult = typeof DouyinUploadResult.Type;

export const DouyinPublishResult = Schema.Struct({
  draftId: TrimmedNonEmptyString,
  state: Schema.Literals(["published", "unknown", "failed"]),
  videoId: Schema.optional(Schema.String),
  message: Schema.optional(Schema.String),
});
export type DouyinPublishResult = typeof DouyinPublishResult.Type;

export const DouyinLoginResult = Schema.Struct({
  state: DouyinLoginState,
  qrImageDataUrl: Schema.optional(Schema.String),
  retryAfterSeconds: Schema.optional(Schema.Int),
  expiresAt: Schema.optional(Schema.String),
  message: Schema.optional(Schema.String),
});
export type DouyinLoginResult = typeof DouyinLoginResult.Type;

export class DouyinIntegrationError extends Schema.TaggedError<DouyinIntegrationError>()(
  "DouyinIntegrationError",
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
