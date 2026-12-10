// @effect-diagnostics-next-line nodeBuiltinImport:off - signs fixture requests with Ed25519.
import * as NodeCrypto from "node:crypto";
import { describe, expect, it } from "vite-plus/test";

import {
  museBodySha256,
  museCanonical,
  musePublicKeyFingerprint,
  verifyMuseRequest,
} from "./MuseAuth.ts";
import {
  handleMuseRequest,
  MuseGatewayError,
  pickTailscaleAddress,
  type MuseGateway,
  type MuseThreadProgress,
} from "./MuseHttp.ts";

const pair = NodeCrypto.generateKeyPairSync("ed25519");
const publicKeyX = (pair.publicKey.export({ format: "jwk" }) as { x: string }).x;
const now = 1_766_000_000_000;

function signed(input: {
  readonly path?: string;
  readonly body?: string;
  readonly timestamp?: string;
  readonly nonce?: string;
  readonly method?: string;
}) {
  const timestamp = input.timestamp ?? String(now);
  const nonce = input.nonce ?? "nonce-12345678";
  const method = input.method ?? "GET";
  const path = input.path ?? "/muse/v1/capabilities";
  const body = input.body ?? "";
  const signature = NodeCrypto.sign(
    null,
    Buffer.from(
      museCanonical({ timestamp, method, path, bodySha256: museBodySha256(body) }),
      "utf8",
    ),
    pair.privateKey,
  ).toString("base64url");
  return { timestamp, nonce, signature, method, path, body };
}

const progress: MuseThreadProgress = {
  threadId: "thread-1",
  projectId: "project-1",
  title: "Thread 1",
  archivedAt: null,
  deletedAt: null,
  visible: true,
  modelSelection: null,
  run: { status: "running", ordinal: 1 },
  waitingFor: null,
  error: null,
  latestMessage: null,
};

function gateway(overrides: Partial<MuseGateway> = {}): MuseGateway {
  return {
    capabilities: async () => ({
      projects: [{ projectId: "project-1", title: "P", workspaceRoot: "C:/p" }],
      providers: [
        {
          providerInstanceId: "codex",
          driver: "codex",
          displayName: "Codex",
          models: [{ slug: "gpt", name: "GPT" }],
          usageLimits: "unavailable",
        },
      ],
      commands: [],
    }),
    listThreads: async () => ({ projects: [], threads: [] }),
    listWindows: async () => ({ projects: [], windows: [], currentWindowId: null }),
    currentWindow: async () => null,
    listActivity: async () => ({ entries: [] }),
    createThread: async () => ({ threadId: "thread-1" }),
    readThread: async () => progress,
    sendMessage: async () => undefined,
    switchModel: async (input) => ({
      threadId: input.threadId,
      projectId: progress.projectId,
      title: progress.title,
      visible: true,
      previousModelSelection: { instanceId: "codex", model: "gpt" } as never,
      modelSelection: { instanceId: input.providerInstanceId, model: input.model } as never,
      appliesTo: "immediate",
      switchedRunIds: [],
      messageSent: input.message !== undefined,
      run: progress.run,
      messageCount: 2,
      runCount: 1,
    }),
    interrupt: async () => undefined,
    getUpdateStatus: async () => ({
      supported: true,
      currentVersion: "1.2.3",
      status: "idle",
      updateAvailable: false,
      availableVersion: null,
      downloadedVersion: null,
      downloadPercent: null,
      checkedAt: null,
      message: null,
    }),
    restartUpdate: async () => ({ accepted: true }),
    storeAttachments: async (files) =>
      files.map((file, index) => ({
        type: file.type,
        id: `pending-test-${index}`,
        name: file.name,
        mimeType: file.mimeType,
        sizeBytes: file.bytes.byteLength,
      })) as never,
    discardAttachment: async () => undefined,
    ...overrides,
  };
}

async function call(input: {
  request: ReturnType<typeof signed>;
  config?: { enabled: boolean; port: number; publicKeyX: string };
  gate?: MuseGateway;
  seen?: Map<string, number>;
  idempotency?: Map<string, string>;
  query?: URLSearchParams;
  nowMs?: number;
}) {
  const audit: Array<Record<string, unknown>> = [];
  const result = await handleMuseRequest({
    request: {
      method: input.request.method,
      path: input.request.path,
      query: input.query ?? new URLSearchParams(),
      headers: {
        "x-muse-timestamp": input.request.timestamp,
        "x-muse-nonce": input.request.nonce,
        "x-muse-signature": input.request.signature,
      },
      body: input.request.body,
    },
    config: input.config ?? { enabled: true, port: 3426, publicKeyX },
    gateway: input.gate ?? gateway(),
    seenNonces: input.seen ?? new Map(),
    idempotency: input.idempotency ?? new Map(),
    nowMs: input.nowMs ?? now,
    audit: async (line) => {
      audit.push(line);
    },
  });
  return { result, audit };
}

describe("Muse auth and controller core", () => {
  it("accepts a valid signature once and rejects replays and expiries", () => {
    const seen = new Map<string, number>();
    const request = signed({});
    expect(verifyMuseRequest({ request, publicKeyX, nowMs: now, seenNonces: seen })).toEqual({
      ok: true,
    });
    expect(verifyMuseRequest({ request, publicKeyX, nowMs: now, seenNonces: seen })).toEqual({
      ok: false,
      reason: "replay",
    });
    expect(
      verifyMuseRequest({
        request: signed({ timestamp: String(now - 5 * 60_000 - 1) }),
        publicKeyX,
        nowMs: now,
        seenNonces: new Map(),
      }),
    ).toEqual({ ok: false, reason: "expired" });
    expect(musePublicKeyFingerprint(publicKeyX)).toMatch(/^[a-f0-9]{64}$/u);
  });

  it("rejects disabled controllers and bad signatures before routing", async () => {
    const disabled = await call({
      request: signed({}),
      config: { enabled: false, port: 3426, publicKeyX },
    });
    expect(disabled.result.status).toBe(403);
    const tampered = signed({});
    tampered.path = "/muse/v1/threads/other";
    expect((await call({ request: tampered })).result.status).toBe(401);
  });

  it("serves capabilities with native and Magpie-split providers", async () => {
    const { result } = await call({ request: signed({}) });
    expect(result.status).toBe(200);
    expect(JSON.stringify(result.body)).toContain('"providerInstanceId":"codex"');
    expect(JSON.stringify(result.body)).toContain('"usageLimits":"unavailable"');
  });

  it("reads update status and restarts to update through signed routes", async () => {
    let restarts = 0;
    const updateStatus = {
      supported: true,
      currentVersion: "1.2.3",
      status: "downloaded",
      updateAvailable: true,
      availableVersion: "1.2.4",
      downloadedVersion: "1.2.4",
      downloadPercent: 100,
      checkedAt: "2026-12-10T00:00:00.000Z",
      message: null,
    };
    const gate = gateway({
      getUpdateStatus: async () => updateStatus,
      restartUpdate: async () => {
        restarts += 1;
        return { accepted: true };
      },
    });
    const read = await call({ request: signed({ path: "/muse/v1/update" }), gate });
    expect(read.result).toEqual({ status: 200, body: updateStatus });
    const restart = await call({
      request: signed({ method: "POST", path: "/muse/v1/update/restart" }),
      gate,
    });
    expect(restart.result).toEqual({ status: 202, body: { accepted: true } });
    expect(restarts).toBe(1);
    expect(restart.audit.at(-1)).toMatchObject({
      action: "update.restart",
      path: "/update/restart",
      result: "accepted",
    });
  });

  it("creates idempotently and reads a thread", async () => {
    const idempotency = new Map<string, string>();
    let creates = 0;
    const gate = gateway({
      createThread: async () => {
        creates += 1;
        return { threadId: "thread-1" };
      },
    });
    const body = JSON.stringify({
      clientRequestId: "client-request-1",
      projectId: "project-1",
      title: "Task",
      providerInstanceId: "codex",
      model: "gpt",
      message: "hi",
    });
    const first = await call({
      request: signed({ method: "POST", path: "/muse/v1/threads", body }),
      gate,
      idempotency,
    });
    expect(first.result.status).toBe(202);
    const replay = await call({
      request: signed({
        method: "POST",
        path: "/muse/v1/threads",
        body,
        nonce: "nonce-abcdefgh",
      }),
      gate,
      idempotency,
    });
    expect(replay.result).toMatchObject({ status: 200, body: { replayed: true } });
    expect(creates).toBe(1);
    const read = await call({
      request: signed({ path: "/muse/v1/threads/thread-1" }),
      gate,
    });
    expect(read.result).toMatchObject({ status: 200, body: { threadId: "thread-1" } });
  });

  it("passes modelOptions through create and rejects malformed option payloads", async () => {
    let captured: unknown;
    const gate = gateway({
      createThread: async (input) => {
        captured = input;
        return { threadId: "thread-1" };
      },
    });
    const body = JSON.stringify({
      clientRequestId: "client-request-options",
      projectId: "project-1",
      title: "Task",
      providerInstanceId: "codex",
      model: "gpt",
      message: "hi",
      modelOptions: [{ id: "reasoningEffort", value: "max" }],
    });
    const ok = await call({
      request: signed({ method: "POST", path: "/muse/v1/threads", body }),
      gate,
    });
    expect(ok.result.status).toBe(202);
    expect(captured).toMatchObject({
      modelOptions: [{ id: "reasoningEffort", value: "max" }],
    });

    let creates = 0;
    const badGate = gateway({
      createThread: async () => {
        creates += 1;
        return { threadId: "thread-1" };
      },
    });
    const bad = await call({
      request: signed({
        method: "POST",
        path: "/muse/v1/threads",
        body: JSON.stringify({
          clientRequestId: "client-request-options-2",
          projectId: "project-1",
          title: "Task",
          providerInstanceId: "codex",
          model: "gpt",
          message: "hi",
          modelOptions: [{ id: "reasoningEffort", value: 1 }],
        }),
      }),
      gate: badGate,
    });
    expect(bad.result).toMatchObject({
      status: 400,
      body: { error: { code: "invalidModelOptions" } },
    });
    expect(creates).toBe(0);
  });

  it("returns 400 for missing create fields and 404 for unknown routes", async () => {
    const missing = await call({
      request: signed({
        method: "POST",
        path: "/muse/v1/threads",
        body: JSON.stringify({ clientRequestId: "client-request-1" }),
      }),
    });
    expect(missing.result.status).toBe(400);
    const unknown = await call({ request: signed({ path: "/muse/v1/unknown" }) });
    expect(unknown.result.status).toBe(404);
  });

  it("returns 400 JSON for a malformed request body", async () => {
    const malformed = await call({
      request: signed({ method: "POST", path: "/muse/v1/threads", body: "{" }),
    });
    expect(malformed.result).toMatchObject({
      status: 400,
      body: { error: { code: "invalidJson" } },
    });
  });

  it("only ever picks a Tailscale 100.64/10 address", () => {
    expect(
      pickTailscaleAddress({
        eth0: [{ family: "IPv4", address: "192.168.1.5" }],
        tail: [{ family: "IPv4", address: "100.101.2.3" }],
      }),
    ).toBe("100.101.2.3");
    expect(
      pickTailscaleAddress({ eth0: [{ family: "IPv4", address: "0.0.0.0" }] }),
    ).toBeUndefined();
    expect(pickTailscaleAddress({})).toBeUndefined();
  });
});

const realThreadId =
  "thread:project:7553ec73-7b44-4852-a907-1871122a6e17:fa13c800-8683-4534-9ab8-4ce9f09ba411";

describe("Muse thread route ids", () => {
  it("reads a full real threadId without truncation", async () => {
    let received = "";
    const gate = gateway({
      readThread: async (threadId) => {
        received = threadId;
        return { ...progress, threadId };
      },
    });
    const { result } = await call({
      request: signed({ path: `/muse/v1/threads/${realThreadId}` }),
      gate,
    });
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ threadId: realThreadId });
    expect(received).toBe(realThreadId);
  });

  it("waits on a full real threadId", async () => {
    let received = "";
    const gate = gateway({
      readThread: async (threadId) => {
        received = threadId;
        return { ...progress, threadId, run: null };
      },
    });
    const { result } = await call({
      request: signed({ path: `/muse/v1/threads/${realThreadId}/wait` }),
      gate,
      query: new URLSearchParams({ timeoutMs: "1000" }),
    });
    expect(result.status).toBe(200);
    expect(received).toBe(realThreadId);
  });

  it("sends to and interrupts a full real threadId", async () => {
    const sent: Array<{ threadId: string; text: string }> = [];
    const interrupted: string[] = [];
    const gate = gateway({
      sendMessage: async (threadId, text) => {
        sent.push({ threadId, text });
      },
      interrupt: async (threadId) => {
        interrupted.push(threadId);
      },
    });
    const send = await call({
      request: signed({
        method: "POST",
        path: `/muse/v1/threads/${realThreadId}/messages`,
        body: JSON.stringify({ text: "继续" }),
      }),
      gate,
    });
    expect(send.result.status).toBe(202);
    expect(sent).toEqual([{ threadId: realThreadId, text: "继续" }]);
    const interrupt = await call({
      request: signed({ method: "POST", path: `/muse/v1/threads/${realThreadId}/interrupt` }),
      gate,
    });
    expect(interrupt.result.status).toBe(202);
    expect(interrupted).toEqual([realThreadId]);
  });

  it("switches an existing thread in place and returns JSON", async () => {
    const switched: Array<unknown> = [];
    const gate = gateway({
      switchModel: async (input) => {
        switched.push(input);
        return {
          threadId: input.threadId,
          projectId: "project-1",
          title: "Thread 1",
          visible: true,
          previousModelSelection: { instanceId: "codex", model: "gpt" } as never,
          modelSelection: {
            instanceId: input.providerInstanceId,
            model: input.model,
            options: input.modelOptions,
          } as never,
          appliesTo: "immediate",
          switchedRunIds: [],
          messageSent: true,
          run: { status: "queued", ordinal: 2 },
          messageCount: 2,
          runCount: 2,
        };
      },
    });
    const body = JSON.stringify({
      providerInstanceId: "magpie-codearts",
      model: "deepseek-v4",
      modelOptions: [{ id: "reasoningEffort", value: "max" }],
      message: " Continue ",
    });
    const { result, audit } = await call({
      request: signed({
        method: "POST",
        path: `/muse/v1/threads/${realThreadId}/switch-model`,
        body,
      }),
      gate,
    });

    expect(result.status).toBe(202);
    expect(switched[0]).toMatchObject({
      threadId: realThreadId,
      providerInstanceId: "magpie-codearts",
      model: "deepseek-v4",
      modelOptions: [{ id: "reasoningEffort", value: "max" }],
      message: "Continue",
    });
    expect(result.body).toMatchObject({
      threadId: realThreadId,
      messageSent: true,
      run: { status: "queued", ordinal: 2 },
      modelSelection: {
        instanceId: "magpie-codearts",
        model: "deepseek-v4",
        options: [{ id: "reasoningEffort", value: "max" }],
      },
    });
    expect(audit.at(-1)).toMatchObject({
      action: "thread.switch-model",
      threadId: realThreadId,
      providerInstanceId: "magpie-codearts",
      model: "deepseek-v4",
      result: "accepted",
    });
  });

  it("supports switching the model without sending a message", async () => {
    const gate = gateway({
      switchModel: async (input) => ({
        threadId: input.threadId,
        projectId: "project-1",
        title: "Thread 1",
        visible: true,
        previousModelSelection: { instanceId: "codex", model: "gpt" } as never,
        modelSelection: { instanceId: input.providerInstanceId, model: input.model } as never,
        appliesTo: "immediate",
        switchedRunIds: [],
        messageSent: false,
        run: { status: "completed", ordinal: 1 },
        messageCount: 1,
        runCount: 1,
      }),
    });
    const body = JSON.stringify({
      providerInstanceId: "magpie-codearts",
      model: "deepseek-v4",
      modelOptions: [],
    });
    const { result } = await call({
      request: signed({
        method: "POST",
        path: `/muse/v1/threads/${realThreadId}/switch-model`,
        body,
      }),
      gate,
    });
    expect(result.status).toBe(200);
    expect(result.body).toMatchObject({ messageSent: false });
  });

  it("rejects malformed switch-model requests with JSON and no dispatch", async () => {
    let calls = 0;
    const gate = gateway({
      switchModel: async () => {
        calls += 1;
        return progress as never;
      },
    });
    for (const [body, code] of [
      [JSON.stringify({ providerInstanceId: "codex" }), "invalidRequest"],
      [
        JSON.stringify({ providerInstanceId: "codex", model: "gpt", message: "  " }),
        "invalidRequest",
      ],
      [
        JSON.stringify({
          providerInstanceId: "codex",
          model: "gpt",
          modelOptions: [{ id: "reasoningEffort", value: 3 }],
        }),
        "invalidModelOptions",
      ],
    ] as const) {
      const { result } = await call({
        request: signed({
          method: "POST",
          path: `/muse/v1/threads/${realThreadId}/switch-model`,
          body,
        }),
        gate,
      });
      expect(result.status).toBe(400);
      expect(result.body).toMatchObject({ error: { code } });
    }
    expect(calls).toBe(0);
  });

  it("returns the current run status in a JSON threadBusy response", async () => {
    const gate = gateway({
      switchModel: async () => {
        throw new MuseGatewayError(
          "threadBusy",
          "Thread is running.",
          "Wait for the run to finish.",
          409,
          { threadId: realThreadId, run: { status: "running", ordinal: 3 } },
        );
      },
    });
    const body = JSON.stringify({
      providerInstanceId: "magpie-codearts",
      model: "deepseek-v4",
    });
    const { result } = await call({
      request: signed({
        method: "POST",
        path: `/muse/v1/threads/${realThreadId}/switch-model`,
        body,
      }),
      gate,
    });
    expect(result.status).toBe(409);
    expect(result.body).toMatchObject({
      error: {
        code: "threadBusy",
        details: { threadId: realThreadId, run: { status: "running", ordinal: 3 } },
      },
    });
  });

  it("decodes URL-encoded colons and rejects invalid encoding or unknown actions", async () => {
    let received = "";
    const gate = gateway({
      readThread: async (threadId) => {
        received = threadId;
        return { ...progress, threadId };
      },
    });
    const encoded = encodeURIComponent(realThreadId);
    const decoded = await call({
      request: signed({ path: `/muse/v1/threads/${encoded}` }),
      gate,
    });
    expect(decoded.result.status).toBe(200);
    expect(received).toBe(realThreadId);

    const invalid = await call({
      request: signed({ path: "/muse/v1/threads/bad%ZZ" }),
      gate,
    });
    expect(invalid.result.status).toBe(400);
    const unknown = await call({
      request: signed({ path: `/muse/v1/threads/${realThreadId}/unknown` }),
      gate,
    });
    expect(unknown.result.status).toBe(404);
  });
});

describe("Muse attachments", () => {
  const hello = Buffer.from("hello").toString("base64");

  function storedRecord(
    file: { type: "image" | "file"; name: string; mimeType: string; bytes: Uint8Array },
    index: number,
  ) {
    return {
      type: file.type,
      id: `pending-test-${index}`,
      name: file.name,
      mimeType: file.mimeType,
      sizeBytes: file.bytes.byteLength,
    } as never;
  }

  it("stores a single file and returns its attachment record", async () => {
    let received: Array<{ name: string; bytes: Uint8Array }> = [];
    const gate = gateway({
      storeAttachments: async (files) => {
        received = files.map((file) => ({ name: file.name, bytes: file.bytes }));
        return files.map(storedRecord);
      },
    });
    const body = JSON.stringify({
      name: "notes.txt",
      mimeType: "text/plain",
      dataBase64: hello,
    });
    const { result } = await call({
      request: signed({ method: "POST", path: "/muse/v1/attachments", body }),
      gate,
    });
    expect(result.status).toBe(201);
    expect(result.body).toMatchObject({
      attachments: [
        {
          type: "file",
          id: "pending-test-0",
          name: "notes.txt",
          mimeType: "text/plain",
          sizeBytes: 5,
        },
      ],
    });
    expect(received).toEqual([{ name: "notes.txt", bytes: new Uint8Array(Buffer.from("hello")) }]);
  });

  it("stores a folder with validated relative paths", async () => {
    const gate = gateway({
      storeAttachments: async (files) => files.map(storedRecord),
    });
    const body = JSON.stringify({
      type: "folder",
      name: "src",
      files: [
        { path: "index.ts", mimeType: "text/plain", dataBase64: hello },
        { path: "lib/util.ts", mimeType: "text/plain", dataBase64: hello },
      ],
    });
    const { result } = await call({
      request: signed({ method: "POST", path: "/muse/v1/attachments", body }),
      gate,
    });
    expect(result.status).toBe(201);
    expect(
      (result.body as { attachments: Array<{ name: string }> }).attachments.map(
        (file) => file.name,
      ),
    ).toEqual(["src/index.ts", "src/lib/util.ts"]);
  });

  it("sends folder attachment records by reference", async () => {
    let sent: ReadonlyArray<{ name: string }> = [];
    const gate = gateway({
      storeAttachments: async (files) => files.map(storedRecord),
      sendMessage: async (_threadId, _text, attachments) => {
        sent = attachments;
      },
    });
    const uploadBody = JSON.stringify({
      type: "folder",
      name: "src",
      files: [{ path: "index.ts", mimeType: "text/plain", dataBase64: hello }],
    });
    const uploaded = await call({
      request: signed({ method: "POST", path: "/muse/v1/attachments", body: uploadBody }),
      gate,
    });
    expect(uploaded.result.status).toBe(201);
    const attachments = (
      uploaded.result.body as { attachments: ReadonlyArray<Record<string, unknown>> }
    ).attachments;
    const sendBody = JSON.stringify({ text: "Read the folder", attachments });
    const sentResult = await call({
      request: signed({
        method: "POST",
        path: `/muse/v1/threads/${realThreadId}/messages`,
        body: sendBody,
      }),
      gate,
    });
    expect(sentResult.result.status).toBe(202);
    expect(sent).toEqual([
      {
        type: "file",
        id: "pending-test-0",
        name: "src/index.ts",
        mimeType: "text/plain",
        sizeBytes: 5,
      },
    ]);
  });

  it("rejects traversal, absolute paths, reserved names and executable types", async () => {
    const cases: Array<{ attachment: Record<string, unknown>; code: string }> = [
      {
        attachment: { name: "../evil.txt", mimeType: "text/plain", dataBase64: hello },
        code: "invalidAttachment",
      },
      {
        attachment: {
          name: "src",
          files: [{ path: "../secret.txt", mimeType: "text/plain", dataBase64: hello }],
        },
        code: "invalidAttachment",
      },
      {
        attachment: {
          name: "src",
          files: [{ path: "C:\\secret.txt", mimeType: "text/plain", dataBase64: hello }],
        },
        code: "invalidAttachment",
      },
      {
        attachment: { name: "CON.txt", mimeType: "text/plain", dataBase64: hello },
        code: "invalidAttachment",
      },
      {
        attachment: { name: "setup.exe", mimeType: "application/octet-stream", dataBase64: hello },
        code: "attachmentTypeBlocked",
      },
    ];
    let stores = 0;
    const gate = gateway({
      storeAttachments: async () => {
        stores += 1;
        return [];
      },
    });
    for (const testCase of cases) {
      const { result } = await call({
        request: signed({
          method: "POST",
          path: "/muse/v1/attachments",
          body: JSON.stringify(testCase.attachment),
        }),
        gate,
      });
      expect(result.status).toBe(400);
      expect(result.body).toMatchObject({ error: { code: testCase.code } });
    }
    expect(stores).toBe(0);
  });

  it("rejects an oversized folder file count before storing", async () => {
    let stores = 0;
    const gate = gateway({
      storeAttachments: async () => {
        stores += 1;
        return [];
      },
    });
    const files = Array.from({ length: 101 }, (_, index) => ({
      path: `file-${index}.txt`,
      mimeType: "text/plain",
      dataBase64: hello,
    }));
    const { result } = await call({
      request: signed({
        method: "POST",
        path: "/muse/v1/attachments",
        body: JSON.stringify({ type: "folder", name: "many", files }),
      }),
      gate,
    });
    expect(result.status).toBe(400);
    expect(result.body).toMatchObject({ error: { code: "invalidAttachment" } });
    expect(stores).toBe(0);
  });

  it("sends stored attachments with the message", async () => {
    let sent: {
      threadId: string;
      text: string;
      attachments: ReadonlyArray<{ name: string }>;
    } | null = null;
    const gate = gateway({
      storeAttachments: async (files) => files.map(storedRecord),
      sendMessage: async (threadId, text, attachments) => {
        sent = { threadId, text, attachments };
      },
    });
    const body = JSON.stringify({
      text: "Review the attached file",
      attachments: [{ name: "review.txt", mimeType: "text/plain", dataBase64: hello }],
    });
    const { result } = await call({
      request: signed({
        method: "POST",
        path: `/muse/v1/threads/${realThreadId}/messages`,
        body,
      }),
      gate,
    });
    expect(result.status).toBe(202);
    expect(sent).toMatchObject({
      threadId: realThreadId,
      text: "Review the attached file",
      attachments: [{ name: "review.txt", sizeBytes: 5 }],
    });
  });

  it("rejects an attachment reference above the 16 MiB file limit", async () => {
    let sent = 0;
    const gate = gateway({
      sendMessage: async () => {
        sent += 1;
      },
    });
    const body = JSON.stringify({
      text: "Too big",
      attachments: [
        {
          id: "pending-big",
          type: "file",
          name: "big.bin",
          mimeType: "application/octet-stream",
          sizeBytes: 16 * 1024 * 1024 + 1,
        },
      ],
    });
    const { result } = await call({
      request: signed({
        method: "POST",
        path: `/muse/v1/threads/${realThreadId}/messages`,
        body,
      }),
      gate,
    });
    expect(result.status).toBe(413);
    expect(result.body).toMatchObject({ error: { code: "attachmentTooLarge" } });
    expect(sent).toBe(0);
  });

  it("allows an attachment-only message but requires a message when switching models", async () => {
    let sent = 0;
    const gate = gateway({
      storeAttachments: async (files) => files.map(storedRecord),
      sendMessage: async () => {
        sent += 1;
      },
    });
    const send = await call({
      request: signed({
        method: "POST",
        path: `/muse/v1/threads/${realThreadId}/messages`,
        body: JSON.stringify({
          attachments: [{ name: "only.txt", mimeType: "text/plain", dataBase64: hello }],
        }),
      }),
      gate,
    });
    expect(send.result.status).toBe(202);
    expect(sent).toBe(1);

    const switched = await call({
      request: signed({
        method: "POST",
        path: `/muse/v1/threads/${realThreadId}/switch-model`,
        body: JSON.stringify({
          providerInstanceId: "codex",
          model: "gpt",
          attachments: [{ name: "only.txt", mimeType: "text/plain", dataBase64: hello }],
        }),
      }),
      gate,
    });
    expect(switched.result.status).toBe(400);
    expect(switched.result.body).toMatchObject({ error: { code: "invalidRequest" } });
  });
});
