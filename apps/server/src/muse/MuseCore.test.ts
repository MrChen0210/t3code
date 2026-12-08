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
      messageSent: input.message !== undefined,
      run: progress.run,
      messageCount: 2,
      runCount: 1,
    }),
    interrupt: async () => undefined,
    takeScreenshot: async (input) => ({
      version: "73",
      label: input.label ?? null,
      fileName: "20261208T101010Z-page.png",
      path: "C:\\Users\\demo\\Desktop\\Muse\\Screenshots\\2026-12-08-v73\\20261208T101010Z-page.png",
      sizeBytes: 8,
      createdAt: "2026-12-08T10:10:10.000Z",
      source: input.url !== undefined ? "url" : "thread",
      threadId: input.threadId ?? null,
      pageUrl: input.url ?? "http://127.0.0.1:3427/",
      imageBase64: Buffer.from("png").toString("base64"),
    }),
    listScreenshots: async () => ({
      root: "C:\\Users\\demo\\Desktop\\Muse\\Screenshots",
      folders: [],
    }),
    readScreenshot: async (input) => ({
      version: input.version,
      label: "page",
      fileName: input.fileName,
      path: `C:\\Users\\demo\\Desktop\\Muse\\Screenshots\\2026-12-08-v${input.version}\\${input.fileName}`,
      sizeBytes: 8,
      createdAt: "2026-12-08T10:10:10.000Z",
      source: "thread",
      threadId: null,
      pageUrl: null,
      imageBase64: Buffer.from("png").toString("base64"),
    }),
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

  it("takes a signed screenshot for the current thread page", async () => {
    const shots: Array<unknown> = [];
    const gate = gateway({
      takeScreenshot: async (input) => {
        shots.push(input);
        return {
          version: "73",
          label: input.label ?? null,
          fileName: "20261208T101010Z-verify.png",
          path: "C:\\screenshots\\2026-12-08-v73\\20261208T101010Z-verify.png",
          sizeBytes: 12,
          createdAt: "2026-12-08T10:10:10.000Z",
          source: "thread",
          threadId: realThreadId,
          pageUrl: "http://127.0.0.1:3427/threads/" + realThreadId,
          imageBase64: "cG5n",
        };
      },
    });
    const body = JSON.stringify({ threadId: realThreadId, label: "verify" });
    const { result, audit } = await call({
      request: signed({ method: "POST", path: "/muse/v1/screenshots", body }),
      gate,
    });
    expect(result.status).toBe(202);
    expect(shots).toEqual([{ threadId: realThreadId, url: undefined, label: "verify" }]);
    expect(result.body).toMatchObject({
      version: "73",
      label: "verify",
      fileName: "20261208T101010Z-verify.png",
      source: "thread",
      threadId: realThreadId,
      imageBase64: "cG5n",
    });
    expect(audit.at(-1)).toMatchObject({
      action: "screenshot.take",
      threadId: realThreadId,
      result: "20261208T101010Z-verify.png",
    });
  });

  it("rejects malformed screenshot requests and non-http URLs before capture", async () => {
    let captures = 0;
    const gate = gateway({
      takeScreenshot: async () => {
        captures += 1;
        throw new Error("must not capture");
      },
    });
    for (const body of [
      JSON.stringify({ threadId: "bad id" }),
      JSON.stringify({ url: "file:///C:/Windows/win.ini" }),
      JSON.stringify({ url: "https://example.com/" }),
      JSON.stringify({ label: "not a label!" }),
    ]) {
      const { result } = await call({
        request: signed({ method: "POST", path: "/muse/v1/screenshots", body }),
        gate,
      });
      expect(result.status).toBe(400);
      expect(result.body).toMatchObject({ error: { code: expect.any(String) } });
    }
    expect(captures).toBe(0);
  });

  it("lists and reads screenshots through the signed controller", async () => {
    const root = "C:\\Users\\demo\\Desktop\\Muse\\Screenshots";
    const listing = {
      root,
      folders: [
        {
          name: "2026-12-07-v72",
          version: "72",
          createdAt: "2026-12-07T09:00:00.000Z",
          screenshots: [
            {
              fileName: "20261207T090000Z-old.png",
              path: root + "\\2026-12-07-v72\\20261207T090000Z-old.png",
              sizeBytes: 8,
              createdAt: "2026-12-07T09:00:00.000Z",
            },
          ],
        },
      ],
    };
    const reads: Array<unknown> = [];
    const gate = gateway({
      listScreenshots: async () => listing,
      readScreenshot: async (input) => {
        reads.push(input);
        return {
          version: input.version,
          label: "verify",
          fileName: input.fileName,
          path: root + "\\2026-12-07-v72\\" + input.fileName,
          sizeBytes: 8,
          createdAt: "2026-12-07T09:00:00.000Z",
          source: "thread",
          threadId: null,
          pageUrl: null,
          imageBase64: "cG5n",
        };
      },
    });
    const list = await call({ request: signed({ path: "/muse/v1/screenshots" }), gate });
    expect(list.result.status).toBe(200);
    expect(list.result.body).toEqual(listing);
    const read = await call({
      request: signed({ path: "/muse/v1/screenshots/72" }),
      gate,
      query: new URLSearchParams({ file: "20261207T090000Z-old.png" }),
    });
    expect(read.result.status).toBe(200);
    expect(reads).toEqual([{ version: "72", fileName: "20261207T090000Z-old.png" }]);
    expect(read.result.body).toMatchObject({
      version: "72",
      fileName: "20261207T090000Z-old.png",
      imageBase64: "cG5n",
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
