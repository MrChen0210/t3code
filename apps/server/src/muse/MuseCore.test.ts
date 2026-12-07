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
    }),
    createThread: async () => ({ threadId: "thread-1" }),
    readThread: async () => progress,
    sendMessage: async () => undefined,
    interrupt: async () => undefined,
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
