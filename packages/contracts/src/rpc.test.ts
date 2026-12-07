import { describe, expect, it } from "vite-plus/test";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { AssetCreateUrlResult, AttachmentCreateUploadUrlResult } from "./assets.ts";
import { ORCHESTRATION_V2_WS_METHODS } from "./orchestrationV2.ts";
import { WS_METHODS, WsRpcGroup } from "./rpc.ts";
import { AuthProvidersManageScope } from "./auth.ts";
import { CLIENT_GUARDED_RPC_SCOPES } from "./clientRpcPermissions.ts";

function decodePayload(schema: Parameters<typeof Schema.decodeUnknownExit>[0]) {
  return Schema.decodeUnknownExit(schema);
}

describe("WebSocket RPC contracts", () => {
  it("only accepts asset and upload URLs on their own server routes", () => {
    const decodeAsset = Schema.decodeUnknownExit(AssetCreateUrlResult);
    const decodeUpload = Schema.decodeUnknownExit(AttachmentCreateUploadUrlResult);
    const expiresAt = 10_000;

    expect(
      Exit.isSuccess(
        decodeAsset({ relativeUrl: "/api/assets/token.sig/my%20file.png", expiresAt }),
      ),
    ).toBe(true);
    expect(
      Exit.isSuccess(
        decodeUpload({
          relativeUrl: "/api/attachments/upload/token.sig",
          expiresAt,
          attachmentId: "attachment",
        }),
      ),
    ).toBe(true);

    for (const relativeUrl of [
      "data:text/plain,hello",
      "file:///tmp/document",
      "https://other.example/document",
      "//other.example/document",
      "/api/assets/token/../../../other",
    ]) {
      expect(Exit.isFailure(decodeAsset({ relativeUrl, expiresAt }))).toBe(true);
      expect(
        Exit.isFailure(decodeUpload({ relativeUrl, expiresAt, attachmentId: "attachment" })),
      ).toBe(true);
    }
  });

  it("rejects server-internal commands sent to dispatchCommand", () => {
    const dispatchCommand = WsRpcGroup.requests.get(ORCHESTRATION_V2_WS_METHODS.dispatchCommand);
    if (dispatchCommand === undefined) throw new Error("dispatchCommand is not registered");
    const decode = Schema.decodeUnknownExit(dispatchCommand.payloadSchema);

    expect(
      Exit.isFailure(
        decode({
          type: "checkpoint.rollback.fail",
          commandId: "forged-rollback-failure",
          threadId: "thread-1",
          requestId: "rollback-1",
          message: "Forged failure.",
        }),
      ),
    ).toBe(true);
    expect(
      Exit.isSuccess(
        decode({
          type: "checkpoint.rollback",
          commandId: "rollback-1",
          threadId: "thread-1",
          scopeId: "scope-1",
          checkpointId: "checkpoint-1",
        }),
      ),
    ).toBe(true);
  });

  it("validates skill deployment payloads and protects deployments with provider write scope", () => {
    const deploy = WsRpcGroup.requests.get(WS_METHODS.skillsDeploy);
    if (deploy === undefined) throw new Error("skillsDeploy is not registered");
    const decode = Schema.decodeUnknownExit(deploy.payloadSchema);
    expect(
      Exit.isSuccess(decode({ libraryRecordId: "skill.abc", targetId: "claude.global.user.0" })),
    ).toBe(true);
    expect(Exit.isFailure(decode({ libraryRecordId: "", targetId: "claude.global.user.0" }))).toBe(
      true,
    );
    expect(Exit.isFailure(decode({ libraryRecordId: "skill.abc", targetId: 42 }))).toBe(true);
    expect(CLIENT_GUARDED_RPC_SCOPES[WS_METHODS.skillsDeploy]).toBe(AuthProvidersManageScope);
    expect(Object.hasOwn(CLIENT_GUARDED_RPC_SCOPES, WS_METHODS.skillsLibraryList)).toBe(false);
    expect(Object.hasOwn(CLIENT_GUARDED_RPC_SCOPES, WS_METHODS.skillsDeploymentTargets)).toBe(
      false,
    );
    expect(Object.hasOwn(CLIENT_GUARDED_RPC_SCOPES, WS_METHODS.skillsDeploymentRecords)).toBe(
      false,
    );
    const detail = WsRpcGroup.requests.get(WS_METHODS.skillsLibraryDetail);
    if (detail === undefined) throw new Error("skillsLibraryDetail is not registered");
    const decodeDetail = decodePayload(detail.payloadSchema);
    expect(Exit.isSuccess(decodeDetail({ id: "skill.abc" }))).toBe(true);
    expect(Exit.isSuccess(decodeDetail({ id: "" }))).toBe(false);
    expect(CLIENT_GUARDED_RPC_SCOPES[WS_METHODS.skillsLibraryDelete]).toBe(
      AuthProvidersManageScope,
    );
    const undeploy = WsRpcGroup.requests.get(WS_METHODS.skillsUndeploy);
    if (undeploy === undefined) throw new Error("skillsUndeploy is not registered");
    const decodeUndeploy = decodePayload(undeploy.payloadSchema);
    expect(Exit.isSuccess(decodeUndeploy({ deploymentId: "deploy.abc" }))).toBe(true);
    expect(Exit.isSuccess(decodeUndeploy({ deploymentId: "" }))).toBe(false);
    expect(CLIENT_GUARDED_RPC_SCOPES[WS_METHODS.skillsUndeploy]).toBe(AuthProvidersManageScope);
  });

  it("lets the server pick a new worktree's folder", () => {
    const createWorktree = WsRpcGroup.requests.get(WS_METHODS.vcsCreateWorktree);
    if (createWorktree === undefined) throw new Error("vcs.createWorktree is not registered");
    const decode = Schema.decodeUnknownExit(createWorktree.payloadSchema);
    const request = { cwd: "/repo", refName: "main", newRefName: "feature/x" };

    expect(Exit.isSuccess(decode({ ...request, path: null }))).toBe(true);
    expect(Exit.isFailure(decode({ ...request, path: "/repo/.git/hooks" }))).toBe(true);
  });
});
