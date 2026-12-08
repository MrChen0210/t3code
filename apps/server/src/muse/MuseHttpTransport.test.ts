// @effect-diagnostics nodeBuiltinImport:off - raw sockets and Ed25519 fixtures exercise the listener.
// @effect-diagnostics globalFetch:off - the fixtures exercise the real HTTP listener, not an Effect client.
import * as NodeCrypto from "node:crypto";
import * as NodeNet from "node:net";
import type * as NodeHttp from "node:http";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { museBodySha256, museCanonical } from "./MuseAuth.ts";
import { createMuseHttpServer, type MuseHttpTransportDeps } from "./MuseController.ts";
import type { MuseGateway, MuseThreadProgress } from "./MuseHttp.ts";

const TEST_NOW = 1_766_000_000_000;
const pair = NodeCrypto.generateKeyPairSync("ed25519");
const publicKeyX = (pair.publicKey.export({ format: "jwk" }) as { x: string }).x;

const progress: MuseThreadProgress = {
  threadId: "thread-1",
  projectId: "project-1",
  title: "Thread 1",
  archivedAt: null,
  deletedAt: null,
  visible: true,
  modelSelection: null,
  run: null,
  waitingFor: null,
  error: null,
  latestMessage: null,
};

function gateway(overrides: Partial<MuseGateway> = {}): MuseGateway {
  return {
    capabilities: async () => ({ projects: [], providers: [], commands: [] }),
    createThread: async () => ({ threadId: "thread-1" }),
    readThread: async () => progress,
    sendMessage: async () => undefined,
    takeScreenshot: async () => ({
      version: "73",
      label: null,
      fileName: "20261208T101010Z-page.png",
      path: "C:\\screenshots\\2026-12-08-v73\\20261208T101010Z-page.png",
      sizeBytes: 8,
      createdAt: "2026-12-08T10:10:10.000Z",
      source: "thread",
      threadId: null,
      pageUrl: "http://127.0.0.1:3427/",
      imageBase64: "cG5n",
    }),
    listScreenshots: async () => ({
      root: "C:\\screenshots",
      folders: [],
    }),
    readScreenshot: async (input) => ({
      version: input.version,
      label: "page",
      fileName: input.fileName,
      path: `C:\\screenshots\\2026-12-08-v${input.version}\\${input.fileName}`,
      sizeBytes: 8,
      createdAt: "2026-12-08T10:10:10.000Z",
      source: "thread",
      threadId: null,
      pageUrl: null,
      imageBase64: "cG5n",
    }),
    switchModel: async (input) => ({
      threadId: input.threadId,
      projectId: progress.projectId,
      title: progress.title,
      visible: true,
      previousModelSelection: { instanceId: "codex", model: "gpt" } as never,
      modelSelection: { instanceId: input.providerInstanceId, model: input.model } as never,
      messageSent: input.message !== undefined,
      run: progress.run,
      messageCount: 0,
      runCount: 0,
    }),
    interrupt: async () => undefined,
    ...overrides,
  };
}

function sign(input: {
  readonly method: string;
  readonly path: string;
  readonly body?: string;
  readonly nonce?: string;
}) {
  const timestamp = String(TEST_NOW);
  const nonce = input.nonce ?? `nonce-${NodeCrypto.randomUUID()}`;
  const body = input.body ?? "";
  const signature = NodeCrypto.sign(
    null,
    Buffer.from(
      museCanonical({
        timestamp,
        method: input.method,
        path: input.path,
        bodySha256: museBodySha256(body),
      }),
      "utf8",
    ),
    pair.privateKey,
  ).toString("base64url");
  return {
    "x-muse-timestamp": timestamp,
    "x-muse-nonce": nonce,
    "x-muse-signature": signature,
  };
}

const servers: Array<NodeHttp.Server> = [];

afterEach(async () => {
  for (const server of servers.splice(0)) {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

async function startServer(input: {
  readonly gateway?: MuseGateway;
  readonly bodyReadTimeoutMs?: number;
  readonly beginCall?: MuseHttpTransportDeps["beginCall"];
  readonly audits?: Array<Record<string, unknown>>;
}) {
  const audits = input.audits ?? [];
  let port = 0;
  const server = createMuseHttpServer({
    gateway: input.gateway ?? gateway(),
    getConfig: () => ({ enabled: true, port, publicKeyX }),
    getHealth: () => ({ enabled: true, listening: true, port }),
    now: () => TEST_NOW,
    seenNonces: new Map(),
    idempotency: new Map(),
    audit: async (line) => {
      audits.push(line);
    },
    beginCall: input.beginCall ?? (() => true),
    bodyReadTimeoutMs: input.bodyReadTimeoutMs ?? 200,
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("Server has no port");
  port = address.port;
  return { origin: `http://127.0.0.1:${port}`, port, audits };
}

function rawRequest(port: number, payload: string, timeoutMs = 2_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = NodeNet.connect(port, "127.0.0.1", () => socket.write(payload));
    let data = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk) => {
      data += chunk;
    });
    socket.on("end", () => resolve(data));
    socket.on("error", reject);
    socket.setTimeout(timeoutMs, () => {
      socket.destroy();
      resolve(data);
    });
  });
}

describe("Muse raw HTTP transport", () => {
  it("answers a health probe with JSON and closes the connection", async () => {
    const { origin } = await startServer({});
    const response = await fetch(`${origin}/muse/v1/health`);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("connection")).toBe("close");
    expect(await response.json()).toMatchObject({
      ok: true,
      enabled: true,
      listening: true,
    });
  });

  it("returns a JSON 401 for an unsigned request instead of an empty reply", async () => {
    const { origin, audits } = await startServer({});
    const response = await fetch(`${origin}/muse/v1/capabilities`);
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: { code: "unauthorized" } });
    expect(audits.some((line) => line.action === "http" && line.status === 401)).toBe(true);
  });

  it("handles signed GET and POST requests with JSON", async () => {
    let creates = 0;
    const { origin, audits } = await startServer({
      gateway: gateway({
        createThread: async () => {
          creates += 1;
          return { threadId: "thread-1" };
        },
      }),
    });

    const capabilities = await fetch(`${origin}/muse/v1/capabilities`, {
      headers: sign({ method: "GET", path: "/muse/v1/capabilities" }),
    });
    expect(capabilities.status).toBe(200);
    expect(await capabilities.json()).toEqual({ projects: [], providers: [], commands: [] });

    const body = JSON.stringify({
      clientRequestId: "client-request-123",
      projectId: "project-1",
      title: "Task",
      providerInstanceId: "codex",
      model: "gpt",
      message: "hi",
    });
    const created = await fetch(`${origin}/muse/v1/threads`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...sign({ method: "POST", path: "/muse/v1/threads", body }),
      },
      body,
    });
    expect(created.status).toBe(202);
    expect(await created.json()).toEqual({ threadId: "thread-1" });
    expect(creates).toBe(1);
    expect(audits.some((line) => line.action === "http" && line.status === 202)).toBe(true);
  });

  it("switches an existing thread's model over signed HTTP", async () => {
    const { origin, audits } = await startServer({
      gateway: gateway({
        switchModel: async (input) => ({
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
          messageSent: input.message !== undefined,
          run: { status: "queued", ordinal: 2 },
          messageCount: 2,
          runCount: 2,
        }),
      }),
    });
    const body = JSON.stringify({
      providerInstanceId: "magpie-codearts",
      model: "deepseek-v4",
      modelOptions: [{ id: "reasoningEffort", value: "max" }],
      message: "Continue on the new model",
    });
    const response = await fetch(`${origin}/muse/v1/threads/thread-1/switch-model`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...sign({ method: "POST", path: "/muse/v1/threads/thread-1/switch-model", body }),
      },
      body,
    });
    expect(response.status).toBe(202);
    expect(await response.json()).toMatchObject({
      threadId: "thread-1",
      messageSent: true,
      modelSelection: {
        instanceId: "magpie-codearts",
        model: "deepseek-v4",
        options: [{ id: "reasoningEffort", value: "max" }],
      },
      run: { status: "queued", ordinal: 2 },
    });
    expect(audits.some((line) => line.action === "thread.switch-model")).toBe(true);
  });

  it("serves a signed screenshot request and read over the real HTTP listener", async () => {
    const { origin, audits } = await startServer({
      gateway: gateway({
        takeScreenshot: async () => ({
          version: "73",
          label: "verify",
          fileName: "20261208T101010Z-verify.png",
          path: "C:\\screenshots\\2026-12-08-v73\\20261208T101010Z-verify.png",
          sizeBytes: 12,
          createdAt: "2026-12-08T10:10:10.000Z",
          source: "thread",
          threadId: "thread-1",
          pageUrl: "http://127.0.0.1:3427/threads/thread-1",
          imageBase64: "cG5n",
        }),
        readScreenshot: async (input) => ({
          version: input.version,
          label: "verify",
          fileName: input.fileName,
          path: `C:\\screenshots\\2026-12-08-v${input.version}\\${input.fileName}`,
          sizeBytes: 12,
          createdAt: "2026-12-08T10:10:10.000Z",
          source: "thread",
          threadId: null,
          pageUrl: null,
          imageBase64: "cG5n",
        }),
      }),
    });
    const body = JSON.stringify({ threadId: "thread-1", label: "verify" });
    const captured = await fetch(`${origin}/muse/v1/screenshots`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...sign({ method: "POST", path: "/muse/v1/screenshots", body }),
      },
      body,
    });
    expect(captured.status).toBe(202);
    expect(await captured.json()).toMatchObject({
      version: "73",
      label: "verify",
      fileName: "20261208T101010Z-verify.png",
      imageBase64: "cG5n",
    });
    expect(audits.some((line) => line.action === "screenshot.take")).toBe(true);

    const read = await fetch(`${origin}/muse/v1/screenshots/73?file=20261208T101010Z-verify.png`, {
      headers: sign({
        method: "GET",
        path: "/muse/v1/screenshots/73",
      }),
    });
    expect(read.status).toBe(200);
    expect(await read.json()).toMatchObject({
      version: "73",
      fileName: "20261208T101010Z-verify.png",
      imageBase64: "cG5n",
    });
    expect(audits.some((line) => line.action === "screenshot.read")).toBe(true);
  });
  it("returns a JSON 408 when a request body stalls", async () => {
    const { port } = await startServer({ bodyReadTimeoutMs: 100 });
    const response = await rawRequest(
      port,
      "POST /muse/v1/threads HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Type: application/json\r\nContent-Length: 100\r\n\r\n{",
    );
    expect(response).toContain("HTTP/1.1 408");
    expect(response).toContain("bodyTimeout");
    expect(response).not.toBe("");
  });

  it("returns a JSON 400 for an HTTP parse error", async () => {
    const { port } = await startServer({});
    const response = await rawRequest(port, "BOGUS REQUEST\r\n\r\n");
    expect(response).toContain("HTTP/1.1 400 Bad Request");
    expect(response).toContain("badRequest");
    expect(response).not.toBe("");
  });
});
