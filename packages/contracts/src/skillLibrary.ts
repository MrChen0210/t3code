import * as Schema from "effect/Schema";

export const SkillLibraryConflictStatus = Schema.Literals(["none", "duplicate", "name-conflict"]);
export type SkillLibraryConflictStatus = typeof SkillLibraryConflictStatus.Type;

export const SkillLibrarySourceType = Schema.Literals([
  "local-folder",
  "local-zip",
  "git",
  "market",
  "agent-scan",
  "created",
]);
export type SkillLibrarySourceType = typeof SkillLibrarySourceType.Type;

export const SkillLibraryRecord = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.String,
  tags: Schema.Array(Schema.String),
  sourceType: Schema.optional(SkillLibrarySourceType),
  sourcePath: Schema.String,
  sourceUrl: Schema.optional(Schema.String),
  sourceRef: Schema.optional(Schema.String),
  sourceCommit: Schema.optional(Schema.String),
  sourceSubdir: Schema.optional(Schema.String),
  sourceLabel: Schema.optional(Schema.String),
  sourceAgent: Schema.optional(Schema.String),
  sourceAgentLabel: Schema.optional(Schema.String),
  sourceScope: Schema.optional(Schema.Literals(["global", "project"])),
  sourceAgents: Schema.optional(
    Schema.Array(
      Schema.Struct({
        provider: Schema.String,
        label: Schema.String,
        path: Schema.String,
        scope: Schema.Literals(["global", "project"]),
        targetId: Schema.optional(Schema.String),
      }),
    ),
  ),
  importedAt: Schema.String,
  updatedAt: Schema.optional(Schema.String),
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

export const SkillCreateInput = Schema.Struct({
  name: Schema.String,
  description: Schema.String,
  instructions: Schema.String,
  tags: Schema.Array(Schema.String),
});
export type SkillCreateInput = typeof SkillCreateInput.Type;

export const SkillCreateResult = Schema.Struct({
  ok: Schema.Boolean,
  record: Schema.optional(SkillLibraryRecord),
  error: Schema.optional(Schema.String),
});
export type SkillCreateResult = typeof SkillCreateResult.Type;

export const SkillLibraryImportResult = Schema.Struct({
  ok: Schema.Boolean,
  record: Schema.optional(SkillLibraryRecord),
  duplicate: Schema.optional(Schema.Boolean),
  error: Schema.optional(Schema.String),
});
export type SkillLibraryImportResult = typeof SkillLibraryImportResult.Type;

export const SkillInstallSource = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("folder"), path: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("zip"), path: Schema.String }),
  Schema.Struct({
    kind: Schema.Literal("git"),
    url: Schema.String,
    ref: Schema.optional(Schema.String),
    subdir: Schema.optional(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("market"),
    source: Schema.String,
    skillId: Schema.String,
    name: Schema.optional(Schema.String),
  }),
]);
export type SkillInstallSource = typeof SkillInstallSource.Type;

export const SkillInstallFile = Schema.Struct({
  relativePath: Schema.String,
  size: Schema.Number,
  kind: Schema.Literals(["text", "script", "binary"]),
});
export type SkillInstallFile = typeof SkillInstallFile.Type;

export const SkillConflictPolicy = Schema.Literals(["keep", "replace", "rename"]);
export type SkillConflictPolicy = typeof SkillConflictPolicy.Type;

export const SkillInstallPreview = Schema.Struct({
  source: SkillInstallSource,
  name: Schema.String,
  description: Schema.String,
  tags: Schema.Array(Schema.String),
  fileCount: Schema.Number,
  totalBytes: Schema.Number,
  scriptCount: Schema.Number,
  binaryCount: Schema.Number,
  contentHash: Schema.String,
  files: Schema.Array(SkillInstallFile),
  duplicate: Schema.Boolean,
  duplicateRecordId: Schema.optional(Schema.String),
  nameConflictRecordId: Schema.optional(Schema.String),
  nameConflictName: Schema.optional(Schema.String),
  warnings: Schema.Array(Schema.String),
});
export type SkillInstallPreview = typeof SkillInstallPreview.Type;

export const SkillLibraryScanResult = Schema.Struct({
  ok: Schema.Boolean,
  preview: Schema.optional(SkillInstallPreview),
  error: Schema.optional(Schema.String),
});
export type SkillLibraryScanResult = typeof SkillLibraryScanResult.Type;

export const SkillLibraryInstallInput = Schema.Struct({
  source: SkillInstallSource,
  conflictPolicy: Schema.optional(SkillConflictPolicy),
  renameTo: Schema.optional(Schema.String),
});
export type SkillLibraryInstallInput = typeof SkillLibraryInstallInput.Type;

export const SkillLibraryInstallResult = Schema.Struct({
  ok: Schema.Boolean,
  record: Schema.optional(SkillLibraryRecord),
  duplicate: Schema.optional(Schema.Boolean),
  error: Schema.optional(Schema.String),
});
export type SkillLibraryInstallResult = typeof SkillLibraryInstallResult.Type;

export const SkillMarketTab = Schema.Literals(["all", "trending", "hot"]);
export type SkillMarketTab = typeof SkillMarketTab.Type;

export const SkillMarketItem = Schema.Struct({
  id: Schema.String,
  source: Schema.String,
  skillId: Schema.String,
  name: Schema.String,
  installs: Schema.Number,
  installsYesterday: Schema.optional(Schema.Number),
  change: Schema.optional(Schema.Number),
  isOfficial: Schema.optional(Schema.Boolean),
  weeklyInstalls: Schema.optional(Schema.Array(Schema.Number)),
  installable: Schema.Boolean,
});
export type SkillMarketItem = typeof SkillMarketItem.Type;

export const SkillMarketView = Schema.Struct({
  tab: SkillMarketTab,
  query: Schema.String,
  items: Schema.Array(SkillMarketItem),
  sources: Schema.Array(Schema.String),
  limitations: Schema.Array(Schema.String),
});
export type SkillMarketView = typeof SkillMarketView.Type;

export const SkillMarketResult = Schema.Struct({
  ok: Schema.Boolean,
  view: Schema.optional(SkillMarketView),
  error: Schema.optional(Schema.String),
});
export type SkillMarketResult = typeof SkillMarketResult.Type;

export const SkillUpdateStatus = Schema.Literals([
  "update-available",
  "up-to-date",
  "local-modified",
  "no-upstream",
  "failed",
]);
export type SkillUpdateStatus = typeof SkillUpdateStatus.Type;

export const SkillUpdateCheckItem = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  status: SkillUpdateStatus,
  detail: Schema.optional(Schema.String),
  remoteCommit: Schema.optional(Schema.String),
});
export type SkillUpdateCheckItem = typeof SkillUpdateCheckItem.Type;

export const SkillUpdateCheckResult = Schema.Struct({
  ok: Schema.Boolean,
  items: Schema.Array(SkillUpdateCheckItem),
  summary: Schema.Struct({
    updateAvailable: Schema.Number,
    upToDate: Schema.Number,
    localModified: Schema.Number,
    noUpstream: Schema.Number,
    failed: Schema.Number,
  }),
  error: Schema.optional(Schema.String),
});
export type SkillUpdateCheckResult = typeof SkillUpdateCheckResult.Type;

export const SkillUpdateItemStatus = Schema.Literals(["updated", "skipped", "failed"]);
export type SkillUpdateItemStatus = typeof SkillUpdateItemStatus.Type;

export const SkillUpdateItemResult = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  status: SkillUpdateItemStatus,
  detail: Schema.optional(Schema.String),
});
export type SkillUpdateItemResult = typeof SkillUpdateItemResult.Type;

export const SkillUpdateAllResult = Schema.Struct({
  ok: Schema.Boolean,
  items: Schema.Array(SkillUpdateItemResult),
  error: Schema.optional(Schema.String),
});
export type SkillUpdateAllResult = typeof SkillUpdateAllResult.Type;

export const SkillDeploymentStatus = Schema.Literals(["synced", "conflict", "missing"]);
export type SkillDeploymentStatus = typeof SkillDeploymentStatus.Type;

export const SkillDeploymentTarget = Schema.Struct({
  id: Schema.String,
  provider: Schema.String,
  displayName: Schema.optional(Schema.String),
  driverKind: Schema.optional(Schema.String),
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
  method: Schema.Literals(["junction", "copy", "adopted"]),
  deployedAt: Schema.String,
  status: Schema.optional(SkillDeploymentStatus),
  detail: Schema.optional(Schema.String),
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

export const SkillExistingSource = Schema.Struct({
  provider: Schema.String,
  label: Schema.String,
  path: Schema.String,
  scope: Schema.Literals(["global", "project"]),
  targetId: Schema.String,
});
export type SkillExistingSource = typeof SkillExistingSource.Type;

export const SkillExistingCandidate = Schema.Struct({
  key: Schema.String,
  name: Schema.String,
  description: Schema.String,
  contentHash: Schema.String,
  fileCount: Schema.Number,
  totalBytes: Schema.Number,
  scriptCount: Schema.Number,
  binaryCount: Schema.Number,
  status: Schema.Literals(["new", "duplicate", "name-conflict"]),
  duplicateRecordId: Schema.optional(Schema.String),
  conflictRecordId: Schema.optional(Schema.String),
  conflictName: Schema.optional(Schema.String),
  sources: Schema.Array(SkillExistingSource),
});
export type SkillExistingCandidate = typeof SkillExistingCandidate.Type;

export const SkillExistingScanSummary = Schema.Struct({
  sources: Schema.Number,
  candidates: Schema.Number,
  new: Schema.Number,
  duplicate: Schema.Number,
  nameConflict: Schema.Number,
  skipped: Schema.Number,
  errors: Schema.Number,
});
export type SkillExistingScanSummary = typeof SkillExistingScanSummary.Type;

export const SkillExistingScanResult = Schema.Struct({
  ok: Schema.Boolean,
  candidates: Schema.Array(SkillExistingCandidate),
  summary: SkillExistingScanSummary,
  diagnostics: Schema.Array(Schema.String),
  error: Schema.optional(Schema.String),
});
export type SkillExistingScanResult = typeof SkillExistingScanResult.Type;

export const SkillExistingImportSelection = Schema.Struct({
  key: Schema.String,
  policy: Schema.optional(SkillConflictPolicy),
  renameTo: Schema.optional(Schema.String),
});
export type SkillExistingImportSelection = typeof SkillExistingImportSelection.Type;

export const SkillExistingScanInput = Schema.Struct({
  cwd: Schema.optional(Schema.String),
});
export type SkillExistingScanInput = typeof SkillExistingScanInput.Type;

export const SkillExistingImportInput = Schema.Struct({
  cwd: Schema.optional(Schema.String),
  selections: Schema.Array(SkillExistingImportSelection),
});
export type SkillExistingImportInput = typeof SkillExistingImportInput.Type;

export const SkillExistingImportItem = Schema.Struct({
  key: Schema.String,
  name: Schema.String,
  status: Schema.Literals(["imported", "assigned", "duplicate", "skipped", "failed"]),
  recordId: Schema.optional(Schema.String),
  error: Schema.optional(Schema.String),
});
export type SkillExistingImportItem = typeof SkillExistingImportItem.Type;

export const SkillExistingImportResult = Schema.Struct({
  ok: Schema.Boolean,
  items: Schema.Array(SkillExistingImportItem),
  imported: Schema.Number,
  assigned: Schema.Number,
  duplicates: Schema.Number,
  skipped: Schema.Number,
  failed: Schema.Number,
  error: Schema.optional(Schema.String),
});
export type SkillExistingImportResult = typeof SkillExistingImportResult.Type;
