import * as Schema from "effect/Schema";

export const SkillLibraryConflictStatus = Schema.Literals(["none", "duplicate", "name-conflict"]);
export type SkillLibraryConflictStatus = typeof SkillLibraryConflictStatus.Type;

export const SkillLibraryRecord = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.String,
  tags: Schema.Array(Schema.String),
  sourceType: Schema.Literal("local-folder"),
  sourcePath: Schema.String,
  importedAt: Schema.String,
  contentHash: Schema.String,
  skillMdPath: Schema.String,
  libraryPath: Schema.String,
  fileCount: Schema.Number,
  totalBytes: Schema.Number,
  scriptCount: Schema.Number,
  binaryCount: Schema.Number,
  conflictStatus: SkillLibraryConflictStatus,
});
export type SkillLibraryRecord = typeof SkillLibraryRecord.Type;

export const SkillLibraryView = Schema.Struct({
  records: Schema.Array(SkillLibraryRecord),
  diagnostics: Schema.Array(Schema.String),
});
export type SkillLibraryView = typeof SkillLibraryView.Type;

export const SkillLibraryImportResult = Schema.Struct({
  ok: Schema.Boolean,
  record: Schema.optional(SkillLibraryRecord),
  duplicate: Schema.optional(Schema.Boolean),
  error: Schema.optional(Schema.String),
});
export type SkillLibraryImportResult = typeof SkillLibraryImportResult.Type;

export const SkillDeploymentTarget = Schema.Struct({
  id: Schema.String,
  provider: Schema.String,
  scope: Schema.Literals(["global", "project"]),
  rootPath: Schema.String,
  available: Schema.Boolean,
  reason: Schema.String,
});
export type SkillDeploymentTarget = typeof SkillDeploymentTarget.Type;

export const SkillDeploymentRecord = Schema.Struct({
  id: Schema.String,
  libraryRecordId: Schema.String,
  skillName: Schema.String,
  contentHash: Schema.String,
  targetId: Schema.String,
  provider: Schema.String,
  scope: Schema.Literals(["global", "project"]),
  targetRoot: Schema.String,
  targetPath: Schema.String,
  managedPath: Schema.String,
  method: Schema.Literals(["junction", "copy"]),
  deployedAt: Schema.String,
});
export type SkillDeploymentRecord = typeof SkillDeploymentRecord.Type;

export const SkillDeploymentResult = Schema.Struct({
  ok: Schema.Boolean,
  record: Schema.optional(SkillDeploymentRecord),
  error: Schema.optional(Schema.String),
});
export type SkillDeploymentResult = typeof SkillDeploymentResult.Type;

export const SkillDeploymentTargetsView = Schema.Struct({
  targets: Schema.Array(SkillDeploymentTarget),
});
export type SkillDeploymentTargetsView = typeof SkillDeploymentTargetsView.Type;

export const SkillDeploymentRecordsView = Schema.Struct({
  records: Schema.Array(SkillDeploymentRecord),
});
export type SkillDeploymentRecordsView = typeof SkillDeploymentRecordsView.Type;

export const SkillLibraryDetail = Schema.Struct({
  record: SkillLibraryRecord,
  preview: Schema.String,
  previewTruncated: Schema.Boolean,
});
export type SkillLibraryDetail = typeof SkillLibraryDetail.Type;

export const SkillLibraryDetailResult = Schema.Struct({
  ok: Schema.Boolean,
  detail: Schema.optional(SkillLibraryDetail),
  error: Schema.optional(Schema.String),
});
export type SkillLibraryDetailResult = typeof SkillLibraryDetailResult.Type;

export const SkillLibraryDeleteResult = Schema.Struct({
  ok: Schema.Boolean,
  error: Schema.optional(Schema.String),
});
export type SkillLibraryDeleteResult = typeof SkillLibraryDeleteResult.Type;

export const SkillUndeployResult = Schema.Struct({
  ok: Schema.Boolean,
  error: Schema.optional(Schema.String),
});
export type SkillUndeployResult = typeof SkillUndeployResult.Type;
