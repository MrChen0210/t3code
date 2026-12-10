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
      messageCount: 0,
      runCount: 0,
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
  readonly finishes?: Array<{ readonly status: number; readonly body: unknown }>;
}) {
  const audits = input.audits ?? [];
  const finishes = input.finishes ?? [];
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
    finishCall: (outcome) => {
      finishes.push(outcome);
    },
    bodyReadTimeoutMs: input.bodyReadTimeoutMs ?? 200,
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("Server has no port");
  port = address.port;
  return { origin: `http://127.0.0.1:${port}`, port, audits, finishes };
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

  it("lists threads and activity through the private routes", async () => {
    const { origin } = await startServer({
      gateway: gateway({
        listThreads: async () => ({
          projects: [{ projectId: "project-1", title: "Project", workspaceRoot: "C:/p" }],
          threads: [
            {
              threadId: "thread-1",
              projectId: "project-1",
              projectTitle: "Project",
              title: "Thread 1",
              modelSelection: null,
              runStatus: "running",
              visible: true,
              archivedAt: null,
              deletedAt: null,
              lastActivityAt: "2026-12-08T00:00:00.000Z",
            },
          ],
        }),
        listActivity: async () => ({
          entries: [
            {
              id: "1:thread.create:thread-1",
              at: "2026-12-08T00:00:00.000Z",
              threadId: "thread-1",
              threadTitle: "Thread 1",
              projectId: "project-1",
              action: "thread.create",
              source: "muse",
            },
          ],
        }),
      }),
    });

    const threads = await fetch(`${origin}/muse/v1/threads`, {
      headers: sign({ method: "GET", path: "/muse/v1/threads" }),
    });
    expect(threads.status).toBe(200);
    expect(await threads.json()).toMatchObject({
      threads: [{ threadId: "thread-1", runStatus: "running" }],
    });

    const activity = await fetch(`${origin}/muse/v1/activity?limit=10`, {
      headers: sign({ method: "GET", path: "/muse/v1/activity" }),
    });
    expect(activity.status).toBe(200);
    expect(await activity.json()).toMatchObject({
      entries: [{ action: "thread.create", source: "muse" }],
    });
  });

  it("serves signed update status and restart routes", async () => {
    let restarts = 0;
    const { origin, audits } = await startServer({
      gateway: gateway({
        getUpdateStatus: async () => ({
          supported: true,
          currentVersion: "1.2.3",
          status: "downloading",
          updateAvailable: true,
          availableVersion: "1.2.4",
          downloadedVersion: null,
          downloadPercent: 37,
          checkedAt: "2026-12-10T00:00:00.000Z",
          message: null,
        }),
        restartUpdate: async () => {
          restarts += 1;
          return { accepted: true };
        },
      }),
    });

    const status = await fetch(origin + "/muse/v1/update", {
      headers: sign({ method: "GET", path: "/muse/v1/update" }),
    });
    expect(status.status).toBe(200);
    expect(await status.json()).toMatchObject({
      currentVersion: "1.2.3",
      updateAvailable: true,
      downloadPercent: 37,
    });

    const restart = await fetch(origin + "/muse/v1/update/restart", {
      method: "POST",
      headers: sign({ method: "POST", path: "/muse/v1/update/restart" }),
    });
    expect(restart.status).toBe(202);
    expect(await restart.json()).toEqual({ accepted: true });
    expect(restarts).toBe(1);
    expect(
      audits.some((line) => line.action === "update.restart" && line.result === "accepted"),
    ).toBe(true);
  });

  it("lists windows and reads the current window through the private routes", async () => {
    const window = {
      threadId: "thread-1",
      projectId: "project-1",
      projectTitle: "Project",
      title: "Window 1",
      modelSelection: null,
      runStatus: "running",
      visible: true,
      archivedAt: null,
      deletedAt: null,
      lastActivityAt: "2026-12-08T00:00:00.000Z",
      current: true,
      lastOpenedAt: "2026-12-08T00:00:01.000Z",
    };
    const { origin } = await startServer({
      gateway: gateway({
        listWindows: async () => ({
          projects: [{ projectId: "project-1", title: "Project", workspaceRoot: "C:/p" }],
          windows: [window],
          currentWindowId: "thread-1",
        }),
        currentWindow: async () => window,
      }),
    });

    const windows = await fetch(`${origin}/muse/v1/windows`, {
      headers: sign({ method: "GET", path: "/muse/v1/windows" }),
    });
    expect(windows.status).toBe(200);
    expect(await windows.json()).toMatchObject({
      currentWindowId: "thread-1",
      windows: [{ threadId: "thread-1", current: true }],
    });

    const current = await fetch(`${origin}/muse/v1/windows/current`, {
      headers: sign({ method: "GET", path: "/muse/v1/windows/current" }),
    });
    expect(current.status).toBe(200);
    expect(await current.json()).toMatchObject({
      window: { threadId: "thread-1", current: true },
    });
  });

  it("reports successful and failed call outcomes without request bodies", async () => {
    const finishes: Array<{ readonly status: number; readonly body: unknown }> = [];
    const { origin } = await startServer({ finishes });

    const unauthorized = await fetch(`${origin}/muse/v1/capabilities`);
    expect(unauthorized.status).toBe(401);
    const authorized = await fetch(`${origin}/muse/v1/capabilities`, {
      headers: sign({ method: "GET", path: "/muse/v1/capabilities" }),
    });
    expect(authorized.status).toBe(200);

    expect(finishes.map((outcome) => outcome.status)).toEqual([401, 200]);
    expect(JSON.stringify(finishes)).not.toContain("secret");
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
          appliesTo: "immediate",
          switchedRunIds: [],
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

  it("uploads and discards pending attachments over signed HTTP", async () => {
    const discarded: Array<string> = [];
    const { origin, audits } = await startServer({
      gateway: gateway({
        storeAttachments: async (files) =>
          files.map(
            (file, index) =>
              ({
                type: file.type,
                id: `pending-test-${index}`,
                name: file.name,
                mimeType: file.mimeType,
                sizeBytes: file.bytes.byteLength,
              }) as never,
          ),
        discardAttachment: async (attachmentId) => {
          discarded.push(attachmentId);
        },
      }),
    });
    const body = JSON.stringify({
      name: "notes.txt",
      mimeType: "text/plain",
      dataBase64: Buffer.from("hello").toString("base64"),
    });
    const upload = await fetch(`${origin}/muse/v1/attachments`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...sign({ method: "POST", path: "/muse/v1/attachments", body }),
      },
      body,
    });
    expect(upload.status).toBe(201);
    expect(await upload.json()).toMatchObject({
      attachments: [{ id: "pending-test-0", name: "notes.txt", sizeBytes: 5 }],
    });
    expect(audits.some((line) => line.action === "attachment.upload")).toBe(true);

    const discard = await fetch(`${origin}/muse/v1/attachments/pending-test-0`, {
      method: "DELETE",
      headers: sign({ method: "DELETE", path: "/muse/v1/attachments/pending-test-0" }),
    });
    expect(discard.status).toBe(200);
    expect(await discard.json()).toMatchObject({ attachmentId: "pending-test-0", discarded: true });
    expect(discarded).toEqual(["pending-test-0"]);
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
