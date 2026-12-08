// @effect-diagnostics nodeBuiltinImport:off
import * as NodeHttp from "node:http";

import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import {
  EnvironmentId,
  EventId,
  type OrchestrationV2DomainEvent,
  ProviderInstanceId,
  ProviderThreadId,
  type ResolvedMcpServer,
  RunId,
  type ThreadToolOverrides,
  ThreadId,
  TurnItemId,
} from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { HttpRouter } from "effect/http";

import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
import * as ServerConfig from "../config.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as McpSignInNotices from "./McpSignInNotices.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as McpClientOAuth from "./McpClientOAuth.ts";
import * as McpGateway from "./McpGateway.ts";
import * as McpGatewayHttp from "./McpGatewayHttp.ts";
import type { McpThreadInvocationScope } from "./McpInvocationContext.ts";
import * as McpSessionRegistry from "./McpSessionRegistry.ts";
import { agentTools } from "./resolveAgentTools.ts";

// Live clock throughout: the sign-in's expiry and the handler's refresh check must agree.

interface UpstreamHit {
  readonly path: string;
  readonly headers: NodeHttp.IncomingHttpHeaders;
  readonly body: string;
}

/**
 * An OAuth-protected MCP server: JSON for most methods, SSE for tools/call. A call to the tool
 * `slow` sends one event and holds the stream until released or the caller goes away.
 */
const mockUpstream = Effect.acquireRelease(
  Effect.promise(
    () =>
      new Promise<{
        readonly base: string;
        readonly hits: Array<UpstreamHit>;
        /** Access tokens /mcp refuses as if the upstream revoked them. */
        readonly refused: Set<string>;
        /** Resolves when a held stream's caller disconnects. */
        readonly heldClosed: Promise<void>;
        /** Resolves when a stalled call reached the upstream. */
        readonly stallArrived: Promise<void>;
        readonly releaseHeld: () => void;
        readonly close: () => void;
      }>((resolve) => {
        const hits: Array<UpstreamHit> = [];
        const refused = new Set<string>();
        let held: NodeHttp.ServerResponse | undefined;
        let markClosed: () => void = () => undefined;
        const heldClosed = new Promise<void>((done) => (markClosed = done));
        let markStalled: () => void = () => undefined;
        const stallArrived = new Promise<void>((done) => (markStalled = done));
        const server = NodeHttp.createServer((request, response) => {
          let body = "";
          request.on("data", (chunk) => (body += chunk));
          request.on("end", () => {
            const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
            const json = (status: number, value: unknown, headers = {}) => {
              response.writeHead(status, { "content-type": "application/json", ...headers });
              response.end(JSON.stringify(value));
            };
            const path = (request.url ?? "").split("?")[0] ?? "";
            if (path.startsWith("/.well-known/oauth-protected-resource")) {
              const resource = path.slice("/.well-known/oauth-protected-resource".length) || "/mcp";
              return json(200, { resource: `${base}${resource}`, authorization_servers: [base] });
            }
            if (path === "/.well-known/oauth-authorization-server") {
              return json(200, {
                issuer: base,
                authorization_endpoint: `${base}/authorize`,
                token_endpoint: `${base}/token`,
                registration_endpoint: `${base}/register`,
              });
            }
            if (path === "/register") return json(201, { client_id: "registered" });
            if (path === "/token") {
              const form = new URLSearchParams(body);
              return form.get("grant_type") === "refresh_token"
                ? json(200, { access_token: "second", expires_in: 3600 })
                : json(200, { access_token: "first", expires_in: 3600, refresh_token: "r" });
            }
            hits.push({ path, headers: request.headers, body });
            if (path === "/moved") {
              response.writeHead(302, { location: `${base}/elsewhere` });
              return response.end();
            }
            if (path !== "/mcp") return json(404, {});
            const token = (request.headers.authorization ?? "").replace(/^Bearer /, "");
            if (refused.has(token)) {
              return json(
                401,
                { error: "invalid_token" },
                {
                  "www-authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"`,
                },
              );
            }
            const message = JSON.parse(body) as {
              id?: number;
              method: string;
              params?: { name?: string; protocolVersion?: string };
            };
            if (message.id === undefined) {
              response.writeHead(202);
              return response.end();
            }
            const event = (value: unknown) => `event: message\ndata: ${JSON.stringify(value)}\n\n`;
            if (message.method === "tools/call" && message.params?.name === "stall") {
              // Answers nothing until the caller goes away.
              held = response;
              markStalled();
              response.on("close", () => markClosed());
              return;
            }
            if (message.method === "tools/call") {
              response.writeHead(200, { "content-type": "text/event-stream" });
              response.write(
                event({
                  jsonrpc: "2.0",
                  method: "notifications/progress",
                  params: { progress: 1 },
                }),
              );
              if (message.params?.name === "slow") {
                held = response;
                response.on("close", () => markClosed());
                return;
              }
              response.end(
                event({
                  jsonrpc: "2.0",
                  id: message.id,
                  result: { content: [{ type: "text", text: "done" }] },
                }),
              );
              return;
            }
            if (message.method === "tools/list") {
              return json(200, {
                jsonrpc: "2.0",
                id: message.id,
                result: {
                  tools: [
                    {
                      name: "echo",
                      description: "Echo the given text back.",
                      inputSchema: { type: "object", properties: { text: { type: "string" } } },
                    },
                    {
                      name: "write_file",
                      description: "Write a file.",
                      inputSchema: { type: "object", properties: { path: { type: "string" } } },
                    },
                    {
                      name: "delete_all",
                      description: "Delete everything.",
                      inputSchema: { type: "object" },
                    },
                  ],
                },
              });
            }
            return json(
              200,
              {
                jsonrpc: "2.0",
                id: message.id,
                result: {
                  protocolVersion: message.params?.protocolVersion ?? "2025-06-18",
                  capabilities: { tools: {} },
                  serverInfo: { name: "mock-logs", version: "1.0.0" },
                },
              },
              { "mcp-session-id": "upstream-session", "set-cookie": "upstream=1" },
            );
          });
        });
        server.listen(0, "127.0.0.1", () =>
          resolve({
            base: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
            hits,
            refused,
            heldClosed,
            stallArrived,
            releaseHeld: () => held?.end(),
            close: () => {
              held?.destroy();
              server.close();
            },
          }),
        );
      }),
  ),
  (server) => Effect.sync(server.close),
);

const threadA = ThreadId.make("thread-a");
const threadB = ThreadId.make("thread-b");
const claude = ProviderInstanceId.make("claudeAgent");

const scopeOf = (threadId: ThreadId, providerSessionId: string): McpThreadInvocationScope => ({
  environmentId: EnvironmentId.make("environment:gateway-test"),
  requestNamespace: providerSessionId,
  thread: { threadId, providerSessionId, providerInstanceId: claude },
  client: undefined,
  capabilities: new Set(),
  issuedAt: 0,
});

/** Session bearers as the registry would resolve them. */
const sessions = new Map<string, McpThreadInvocationScope>([
  ["session-a", scopeOf(threadA, "credential-a")],
  ["session-b", scopeOf(threadB, "credential-b")],
  // Still resolves, but thread A has since been given credential-a.
  ["session-a-old", scopeOf(threadA, "credential-a-old")],
]);

const registry = Layer.succeed(
  McpSessionRegistry.McpSessionRegistry,
  McpSessionRegistry.McpSessionRegistry.of({
    issue: () => Effect.die("unused"),
    resolve: (token) => Effect.succeed(sessions.get(token)),
    touch: () => Effect.void,
    revokeProviderSession: () => Effect.void,
    revokeThread: () => Effect.void,
    revokeAll: Effect.void,
  }),
);

/** Per-thread switches a test can change while a routed session stays alive. */
const threadToolOverrides = new Map<ThreadId, ThreadToolOverrides>();

const projections = Layer.mock(ProjectionStore.ProjectionStoreV2)({
  getThreadShell: (threadId) => {
    if (threadId !== threadA && threadId !== threadB) return Effect.succeed(null);
    const toolOverrides = threadToolOverrides.get(threadId);
    return Effect.succeed({
      projectId: null,
      ...(toolOverrides === undefined ? {} : { toolOverrides }),
    } as never);
  },
  getThreadRecords: () =>
    Effect.succeed({
      runs: [
        {
          id: RunId.make("run-a"),
          status: "running",
          rootNodeId: null,
          providerThreadId: ProviderThreadId.make("provider-thread-a"),
          providerInstanceId: claude,
        },
      ],
    } as never),
});

/** Events the relay writes to threads, such as its Sign in notices. */
const written: Array<OrchestrationV2DomainEvent> = [];
const eventSink = Layer.mock(EventSink.EventSinkV2)({
  write: (input) =>
    Effect.sync(() => {
      written.push(...input.events);
      return [];
    }),
});
const ids = Layer.mock(IdAllocator.IdAllocatorV2)({
  allocate: { event: () => Effect.succeed(EventId.make(`event-${written.length}`)) } as never,
  derive: {
    runSignalTurnItem: ({ runId, signal }: { runId: RunId; signal: string }) =>
      TurnItemId.make(`${runId}:${signal}`),
  } as never,
});

const shared = McpGateway.layer.pipe(
  Layer.provideMerge(McpClientOAuth.layer),
  Layer.provide(ServerSecretStore.layer),
  Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "t3-mcp-gateway-test-" })),
  Layer.provide(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);

/** The relay as settings currently configure it: these servers, and the Labs switch. */
const handlerFor = (
  services: Context.Context<McpGateway.McpGateway | McpClientOAuth.McpClientOAuth>,
  options: { readonly enabled: boolean; readonly servers: ReadonlyArray<ResolvedMcpServer> },
) =>
  Effect.acquireRelease(
    Effect.sync(() =>
      HttpRouter.toWebHandler(
        McpGatewayHttp.layer.pipe(
          Layer.provide(Layer.succeedContext(services)),
          Layer.provide(registry),
          Layer.provide(projections),
          Layer.provide(
            McpSignInNotices.layer.pipe(Layer.provide(Layer.mergeAll(projections, eventSink, ids))),
          ),
          Layer.provide(
            ServerSettings.ServerSettingsService.layerTest({
              mcpGatewayEnabled: options.enabled,
              mcpServers: Object.fromEntries(
                options.servers.map((server) => [
                  server.name,
                  {
                    enabled: true,
                    access: server.access,
                    ...(server.readOnlyTools === undefined
                      ? {}
                      : { readOnlyTools: server.readOnlyTools }),
                    transport: server.transport,
                  },
                ]),
              ),
            }),
          ),
        ),
        { disableLogger: true },
      ),
    ),
    ({ dispose }) => Effect.promise(dispose),
  );

const rpc = (method: string, id = 1, params: object = {}) =>
  JSON.stringify({ jsonrpc: "2.0", id, method, params });

const signIn = Effect.fn("signIn")(function* (server: ResolvedMcpServer) {
  const oauth = yield* McpClientOAuth.McpClientOAuth;
  const approved = new URL((yield* oauth.start(server)).authorizationUrl);
  const callback = new URL(approved.searchParams.get("redirect_uri")!);
  callback.searchParams.set("code", "c");
  callback.searchParams.set("state", approved.searchParams.get("state")!);
  yield* oauth.complete(server, callback.toString());
});

const setup = Effect.gen(function* () {
  const upstream = yield* mockUpstream;
  const services = yield* Layer.build(shared);
  const logs: ResolvedMcpServer = {
    name: "logs",
    access: "read-write",
    transport: {
      type: "http",
      url: `${upstream.base}/mcp`,
      headers: [{ name: "X-Team", value: "core", sensitive: false }],
      oauth: { clientId: "registered", clientSecret: { value: "client-secret", sensitive: true } },
    },
  };
  const unsigned: ResolvedMcpServer = {
    name: "docs",
    access: "read-write",
    transport: { type: "http", url: `${upstream.base}/mcp`, headers: [] },
  };
  const local: ResolvedMcpServer = {
    name: "files",
    access: "read-write",
    transport: { type: "stdio", command: "files-mcp", args: [], env: [] },
  };
  yield* signIn(logs).pipe(Effect.provide(services));
  const gateway = Context.get(services, McpGateway.McpGateway);
  const servers = [unsigned, local, logs];
  const route = (enabled = true) =>
    gateway.route({
      enabled,
      providerInstanceId: claude,
      threadId: threadA,
      credentialId: "credential-a",
      endpoint: "http://127.0.0.1:3773/mcp",
      authorizationHeader: "Bearer session-a",
      tools: agentTools(servers, []),
    });
  return { upstream, services, gateway, route, logs, servers };
});

const call = (
  handler: (request: Request) => Promise<Response>,
  path: string,
  init: {
    readonly bearer?: string;
    readonly body?: string | ReadableStream<Uint8Array>;
    readonly headers?: object;
    readonly signal?: AbortSignal;
  } = {},
) =>
  Effect.promise(() =>
    handler(
      new Request(`http://t3.local${path}`, {
        method: "POST",
        body: init.body ?? rpc("initialize"),
        // A streamed body has no Content-Length, which is what the size cap must not rely on.
        ...(init.body instanceof ReadableStream ? { duplex: "half" } : {}),
        ...(init.signal === undefined ? {} : { signal: init.signal }),
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...(init.bearer === undefined ? {} : { authorization: `Bearer ${init.bearer}` }),
          ...init.headers,
        },
      } as RequestInit),
    ),
  );

/** Opens a held tools/call stream and returns its reader once the first event arrived. */
const openHeldStream = Effect.fn("openHeldStream")(function* (
  handler: (request: Request) => Promise<Response>,
  signal?: AbortSignal,
) {
  const response = yield* call(handler, "/mcp/up/logs", {
    bearer: "session-a",
    body: rpc("tools/call", 3, { name: "slow" }),
    headers: { "mcp-session-id": "upstream-session" },
    ...(signal === undefined ? {} : { signal }),
  });
  const reader = response.body!.getReader();
  const first = yield* Effect.promise(() => reader.read());
  return { reader, first: new TextDecoder().decode(first.value) };
});

it.live("points every agent at the gateway while Labs is on", () =>
  Effect.gen(function* () {
    const { route, upstream, gateway } = yield* setup;
    {
      const tools = yield* route();
      const routed = tools.servers.find((server) => server.name === "logs");
      assert.deepStrictEqual(routed?.transport, {
        type: "http",
        url: "http://127.0.0.1:3773/mcp/up/logs",
        headers: [{ name: "Authorization", value: "Bearer session-a", sensitive: true }],
      });
      // Provider config never sees the upstream's address, token, client secret or headers.
      const config = JSON.stringify(routed);
      for (const secret of ["first", "client-secret", upstream.base, "X-Team"]) {
        assert.notInclude(config, secret);
      }
      // Servers T3 holds no sign-in for keep their own; stdio servers stay direct.
      const docs = tools.servers.find((server) => server.name === "docs")?.transport;
      assert.strictEqual(docs?.type === "http" ? docs.url : undefined, `${upstream.base}/mcp`);
      assert.strictEqual(
        tools.servers.find((server) => server.name === "files")?.transport.type,
        "stdio",
      );
    }
    // A server T3 hasn't signed in to keeps its client, but never the secret from settings.
    const unrouted = yield* gateway.route({
      enabled: true,
      providerInstanceId: claude,
      threadId: threadB,
      credentialId: "credential-b",
      endpoint: "http://127.0.0.1:3773/mcp",
      authorizationHeader: "Bearer session-b",
      tools: agentTools(
        [
          {
            name: "mail",
            access: "read-write",
            transport: {
              type: "http",
              url: `${upstream.base}/mcp`,
              headers: [],
              oauth: { clientId: "mine", clientSecret: { value: "mail-secret", sensitive: true } },
            },
          },
        ],
        [],
      ),
    });
    assert.notInclude(JSON.stringify(unrouted), "mail-secret");
    // Nor one T3 can't relay at all, such as plain HTTP off this machine.
    const unrelayable = yield* gateway.route({
      enabled: true,
      providerInstanceId: claude,
      threadId: threadB,
      credentialId: "credential-b",
      endpoint: "http://127.0.0.1:3773/mcp",
      authorizationHeader: "Bearer session-b",
      tools: agentTools(
        [
          {
            name: "plain",
            access: "read-write",
            transport: {
              type: "http",
              url: "http://mcp.example/mcp",
              headers: [],
              oauth: { clientId: "mine", clientSecret: { value: "plain-secret", sensitive: true } },
            },
          },
        ],
        [],
      ),
    });
    assert.notInclude(JSON.stringify(unrelayable), "plain-secret");
    assert.include(JSON.stringify(unrouted), '"clientId":"mine"');
    assert.include(JSON.stringify(yield* route(false)), upstream.base);
  }).pipe(Effect.scoped),
);

it.live("relays a routed session to its upstream with T3's token added only there", () =>
  Effect.gen(function* () {
    const { route, services, upstream, servers } = yield* setup;
    yield* route();
    const { handler } = yield* handlerFor(services, { enabled: true, servers });

    const initialized = yield* call(handler, "/mcp/up/logs", {
      bearer: "session-a",
      headers: { cookie: "t3=session", "mcp-protocol-version": "2025-06-18" },
    });
    assert.strictEqual(initialized.status, 200);
    assert.strictEqual(initialized.headers.get("mcp-session-id"), "upstream-session");
    assert.isNull(initialized.headers.get("set-cookie"));
    const [hit] = upstream.hits;
    assert.strictEqual(hit?.headers.authorization, "Bearer first");
    assert.strictEqual(hit?.headers["x-team"], "core");
    assert.strictEqual(hit?.headers["mcp-protocol-version"], "2025-06-18");
    assert.isUndefined(hit?.headers.cookie);
    assert.notInclude(JSON.stringify(upstream.hits), "session-a");

    // Streams pass through verbatim, notifications included.
    const called = yield* call(handler, "/mcp/up/logs", {
      bearer: "session-a",
      body: rpc("tools/call", 2),
      headers: { "mcp-session-id": "upstream-session" },
    });
    assert.strictEqual(called.headers.get("content-type"), "text/event-stream");
    const events = yield* Effect.promise(() => called.text());
    assert.include(events, "notifications/progress");
    assert.include(events, '"text":"done"');
    assert.strictEqual(upstream.hits[1]?.headers["mcp-session-id"], "upstream-session");

    // Events arrive as the upstream sends them, before it finishes.
    const held = yield* openHeldStream(handler);
    assert.include(held.first, "notifications/progress");
    upstream.releaseHeld();
    assert.isTrue((yield* Effect.promise(() => held.reader.read())).done);

    // A token the upstream revoked early is refreshed once and the call retried.
    upstream.refused.add("first");
    const retried = yield* call(handler, "/mcp/up/logs", { bearer: "session-a" });
    assert.strictEqual(retried.status, 200);
    assert.deepStrictEqual(
      upstream.hits.slice(-2).map((entry) => entry.headers.authorization),
      ["Bearer first", "Bearer second"],
    );
  }).pipe(Effect.scoped),
);

it.live("refuses every request it can't tie to the routed session and current settings", () =>
  Effect.gen(function* () {
    const { route, services, upstream, servers, logs } = yield* setup;
    yield* route();
    const { handler } = yield* handlerFor(services, { enabled: true, servers });
    const status = (
      relay: (request: Request) => Promise<Response>,
      path: string,
      init?: Parameters<typeof call>[2],
    ) => call(relay, path, init).pipe(Effect.map((response) => response.status));

    const unauthenticated = yield* call(handler, "/mcp/up/logs");
    assert.strictEqual(unauthenticated.status, 401);
    // No resource metadata: the agent must not start its own sign-in against the upstream.
    assert.notInclude(unauthenticated.headers.get("www-authenticate") ?? "", "resource_metadata");
    assert.strictEqual(yield* status(handler, "/mcp/up/logs", { bearer: "made-up" }), 401);
    assert.strictEqual(yield* status(handler, "/mcp/up/logs", { bearer: "session-b" }), 404);
    assert.strictEqual(yield* status(handler, "/mcp/up/logs", { bearer: "session-a-old" }), 404);
    assert.strictEqual(yield* status(handler, "/mcp/up/docs", { bearer: "session-a" }), 404);
    assert.strictEqual(yield* status(handler, "/mcp/up/files", { bearer: "session-a" }), 404);
    assert.strictEqual(yield* status(handler, "/mcp/up/logs/extra", { bearer: "session-a" }), 404);
    assert.strictEqual(
      yield* status(handler, "/mcp/up/logs", {
        bearer: "session-a",
        headers: { origin: "https://evil.example" },
      }),
      403,
    );
    // An upstream session this credential never opened is answered as expired.
    assert.strictEqual(
      yield* status(handler, "/mcp/up/logs", {
        bearer: "session-a",
        headers: { "mcp-session-id": "someone-elses" },
      }),
      404,
    );
    // Labs off, the server removed, or moved since the route was made: nothing gets through.
    const { handler: off } = yield* handlerFor(services, { enabled: false, servers });
    assert.strictEqual(yield* status(off, "/mcp/up/logs", { bearer: "session-a" }), 404);
    const { handler: removed } = yield* handlerFor(services, {
      enabled: true,
      servers: servers.filter((server) => server.name !== "logs"),
    });
    assert.strictEqual(yield* status(removed, "/mcp/up/logs", { bearer: "session-a" }), 404);
    const { handler: moved } = yield* handlerFor(services, {
      enabled: true,
      servers: [
        { ...logs, transport: { type: "http", url: `${upstream.base}/other`, headers: [] } },
      ],
    });
    assert.strictEqual(yield* status(moved, "/mcp/up/logs", { bearer: "session-a" }), 404);
    // Same address and client, rotated credentials: a header or the client secret.
    if (logs.transport.type !== "http") throw new Error("logs is an HTTP server");
    const rotated = [
      { ...logs.transport, headers: [{ name: "X-Team", value: "other", sensitive: false }] },
      {
        ...logs.transport,
        oauth: { clientId: "registered", clientSecret: { value: "rotated", sensitive: true } },
      },
    ];
    for (const transport of rotated) {
      const { handler: changed } = yield* handlerFor(services, {
        enabled: true,
        servers: [{ ...logs, transport }],
      });
      assert.strictEqual(yield* status(changed, "/mcp/up/logs", { bearer: "session-a" }), 404);
    }
    // A body past the cap is refused while reading, even without Content-Length.
    const oversized = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let index = 0; index < 9; index += 1) controller.enqueue(new Uint8Array(1024 * 1024));
        controller.close();
      },
    });
    assert.strictEqual(
      yield* status(handler, "/mcp/up/logs", { bearer: "session-a", body: oversized }),
      413,
    );
    assert.deepStrictEqual(upstream.hits, []);
  }).pipe(Effect.scoped),
);

it.live("ends open streams when the credential is revoked or settings change", () =>
  Effect.gen(function* () {
    const { route, services, gateway, servers } = yield* setup;
    yield* route();
    const { handler } = yield* handlerFor(services, { enabled: true, servers });
    yield* call(handler, "/mcp/up/logs", { bearer: "session-a" });

    const revoked = yield* openHeldStream(handler);
    yield* gateway.revokeCredential("credential-a");
    assert.isTrue((yield* Effect.promise(() => revoked.reader.read())).done);
    assert.strictEqual((yield* call(handler, "/mcp/up/logs", { bearer: "session-a" })).status, 404);

    yield* route();
    yield* call(handler, "/mcp/up/logs", { bearer: "session-a" });
    const changed = yield* openHeldStream(handler);
    yield* gateway.policyChanged;
    assert.isTrue((yield* Effect.promise(() => changed.reader.read())).done);

    // A sign-out ends only that server's relays.
    const kept = yield* openHeldStream(handler);
    yield* gateway.serverChanged("docs");
    const relay = yield* gateway.upstream(scopeOf(threadA, "credential-a"), "logs");
    assert.isTrue(yield* relay!.active);
    yield* gateway.serverChanged("logs");
    assert.isFalse(yield* relay!.active);
    assert.isTrue((yield* Effect.promise(() => kept.reader.read())).done);
  }).pipe(Effect.scoped),
);

it.live("cancels the upstream call when the agent hangs up", () =>
  Effect.gen(function* () {
    const { route, services, upstream, servers } = yield* setup;
    yield* route();
    const { handler } = yield* handlerFor(services, { enabled: true, servers });
    yield* call(handler, "/mcp/up/logs", { bearer: "session-a" });
    const held = yield* openHeldStream(handler);
    yield* Effect.promise(() => held.reader.cancel());
    yield* Effect.promise(() => upstream.heldClosed);
  }).pipe(Effect.scoped),
);

it.live("never follows an upstream redirect with the token", () =>
  Effect.gen(function* () {
    const { services, gateway, upstream } = yield* setup;
    const moved: ResolvedMcpServer = {
      name: "moved",
      access: "read-write",
      transport: { type: "http", url: `${upstream.base}/moved`, headers: [] },
    };
    yield* signIn(moved).pipe(Effect.provide(services));
    yield* gateway.route({
      enabled: true,
      providerInstanceId: claude,
      threadId: threadA,
      credentialId: "credential-a",
      endpoint: "http://127.0.0.1:3773/mcp",
      authorizationHeader: "Bearer session-a",
      tools: agentTools([moved], []),
    });
    const { handler } = yield* handlerFor(services, { enabled: true, servers: [moved] });
    const response = yield* call(handler, "/mcp/up/moved", { bearer: "session-a" });
    assert.strictEqual(response.status, 502);
    assert.isNull(response.headers.get("location"));
    assert.deepStrictEqual(
      upstream.hits.map((entry) => entry.path),
      ["/moved"],
    );
  }).pipe(Effect.scoped),
);

it.live("ends routes and dispatches already waiting when the thread's route goes away", () =>
  Effect.gen(function* () {
    const { route, services, gateway, upstream, servers } = yield* setup;
    yield* route();
    const { handler } = yield* handlerFor(services, { enabled: true, servers });
    yield* call(handler, "/mcp/up/logs", { bearer: "session-a" });

    // A tool switch or other detach forgets the thread's route, open streams included.
    const open = yield* openHeldStream(handler);
    yield* gateway.forgetThread(threadA);
    assert.isTrue((yield* Effect.promise(() => open.reader.read())).done);

    // A call the upstream hasn't answered yet is cancelled there, and refused here.
    yield* route();
    yield* call(handler, "/mcp/up/logs", { bearer: "session-a" });
    const waiting = yield* call(handler, "/mcp/up/logs", {
      bearer: "session-a",
      body: rpc("tools/call", 4, { name: "stall" }),
      headers: { "mcp-session-id": "upstream-session" },
    }).pipe(Effect.forkChild);
    yield* Effect.promise(() => upstream.stallArrived);
    yield* gateway.revokeCredential("credential-a");
    assert.strictEqual((yield* Fiber.join(waiting)).status, 404);
    yield* Effect.promise(() => upstream.heldClosed);
  }).pipe(Effect.scoped),
);

it.live("asks for a sign-in when a routed grant is lost, and recovers without a restart", () =>
  Effect.gen(function* () {
    const { route, services, upstream, servers, logs, gateway } = yield* setup;
    yield* route();
    const { handler } = yield* handlerFor(services, { enabled: true, servers });
    yield* call(handler, "/mcp/up/logs", { bearer: "session-a" });
    written.length = 0;
    upstream.refused.add("first");
    upstream.refused.add("second");

    // A failed handshake is the provider's startup failure: no notice from the relay, but the
    // gateway tells the adapter, which shows the card.
    const startup = yield* call(handler, "/mcp/up/logs", { bearer: "session-a" });
    assert.strictEqual(startup.status, 401);
    assert.deepStrictEqual(written, []);
    assert.isTrue(yield* gateway.signInRequired(threadA, "logs"));

    // A call mid-turn has no adapter to report it, so the relay posts the card itself.
    const lost = yield* call(handler, "/mcp/up/logs", {
      bearer: "session-a",
      body: rpc("tools/call", 5),
      headers: { "mcp-session-id": "upstream-session" },
    });
    assert.strictEqual(lost.status, 401);
    const notice = written.find((event) => event.type === "turn-item.updated");
    assert.deepInclude(notice?.type === "turn-item.updated" ? notice.payload : {}, {
      type: "system_notice",
      mcpSignIn: { server: "logs" },
    });

    // Signing in again through T3 serves the same routed session on its next request.
    upstream.refused.clear();
    yield* signIn(logs).pipe(Effect.provide(services));
    const recovered = yield* call(handler, "/mcp/up/logs", { bearer: "session-a" });
    assert.strictEqual(recovered.status, 200);
    assert.isFalse(yield* gateway.signInRequired(threadA, "logs"));
  }).pipe(Effect.scoped),
);

it.live("filters a read-only connector's tools by its manifest and refuses undeclared calls", () =>
  Effect.gen(function* () {
    const { services, gateway, upstream, logs } = yield* setup;
    const readOnlyLogs: ResolvedMcpServer = {
      ...logs,
      access: "read-only",
      readOnlyTools: ["echo"],
    };
    yield* gateway.route({
      enabled: true,
      providerInstanceId: claude,
      threadId: threadA,
      credentialId: "credential-a",
      endpoint: "http://127.0.0.1:3773/mcp",
      authorizationHeader: "Bearer session-a",
      tools: agentTools([readOnlyLogs], []),
    });
    const { handler } = yield* handlerFor(services, { enabled: true, servers: [readOnlyLogs] });
    yield* call(handler, "/mcp/up/logs", { bearer: "session-a" });

    const listed = yield* call(handler, "/mcp/up/logs", {
      bearer: "session-a",
      body: rpc("tools/list", 2),
      headers: { "mcp-session-id": "upstream-session" },
    });
    assert.strictEqual(listed.status, 200);
    const listPayload = JSON.parse(yield* Effect.promise(() => listed.text())) as {
      result: { tools: ReadonlyArray<{ name: string }> };
    };
    assert.deepStrictEqual(
      listPayload.result.tools.map((tool) => tool.name),
      ["echo"],
    );

    // Neither a declared write tool nor a name nobody declared reaches the upstream.
    const before = upstream.hits.length;
    for (const tool of ["write_file", "never_declared"]) {
      const blocked = yield* call(handler, "/mcp/up/logs", {
        bearer: "session-a",
        body: rpc("tools/call", 3, { name: tool }),
        headers: { "mcp-session-id": "upstream-session" },
      });
      assert.strictEqual(blocked.status, 200);
      const payload = JSON.parse(yield* Effect.promise(() => blocked.text())) as {
        error: { code: number; message: string };
      };
      assert.strictEqual(payload.error.code, -32602);
      assert.include(payload.error.message, tool);
      assert.include(payload.error.message, "read-only");
    }
    assert.strictEqual(upstream.hits.length, before);

    // A tool the manifest declares read-only passes through unchanged.
    const allowed = yield* call(handler, "/mcp/up/logs", {
      bearer: "session-a",
      body: rpc("tools/call", 4, { name: "echo" }),
      headers: { "mcp-session-id": "upstream-session" },
    });
    assert.include(yield* Effect.promise(() => allowed.text()), '"text":"done"');

    // The same manifest on a read-write server filters nothing: existing semantics unchanged.
    const readWriteLogs: ResolvedMcpServer = { ...logs, readOnlyTools: ["echo"] };
    yield* gateway.route({
      enabled: true,
      providerInstanceId: claude,
      threadId: threadA,
      credentialId: "credential-a",
      endpoint: "http://127.0.0.1:3773/mcp",
      authorizationHeader: "Bearer session-a",
      tools: agentTools([readWriteLogs], []),
    });
    const { handler: readWriteHandler } = yield* handlerFor(services, {
      enabled: true,
      servers: [readWriteLogs],
    });
    yield* call(readWriteHandler, "/mcp/up/logs", { bearer: "session-a" });
    const all = yield* call(readWriteHandler, "/mcp/up/logs", {
      bearer: "session-a",
      body: rpc("tools/list", 5),
      headers: { "mcp-session-id": "upstream-session" },
    });
    const allPayload = JSON.parse(yield* Effect.promise(() => all.text())) as {
      result: { tools: ReadonlyArray<{ name: string }> };
    };
    assert.deepStrictEqual(
      allPayload.result.tools.map((tool) => tool.name),
      ["echo", "write_file", "delete_all"],
    );
    const write = yield* call(readWriteHandler, "/mcp/up/logs", {
      bearer: "session-a",
      body: rpc("tools/call", 6, { name: "write_file" }),
      headers: { "mcp-session-id": "upstream-session" },
    });
    assert.include(yield* Effect.promise(() => write.text()), '"text":"done"');
  }).pipe(Effect.scoped),
);

it.live(
  "rejects stale tools/call after a thread disables its read-only connector, leaving other threads unaffected",
  () =>
    Effect.gen(function* () {
      const { services, gateway, upstream, logs } = yield* setup;
      const readOnlyLogs: ResolvedMcpServer = {
        ...logs,
        access: "read-only",
        readOnlyTools: ["echo"],
      };
      threadToolOverrides.set(threadA, { mcpServers: { logs: true } });
      threadToolOverrides.set(threadB, { mcpServers: { logs: true } });
      const routeFor = (threadId: ThreadId, credentialId: string, bearer: string) =>
        gateway.route({
          enabled: true,
          providerInstanceId: claude,
          threadId,
          credentialId,
          endpoint: "http://127.0.0.1:3773/mcp",
          authorizationHeader: `Bearer ${bearer}`,
          tools: agentTools([readOnlyLogs], []),
        });
      yield* routeFor(threadA, "credential-a", "session-a");
      yield* routeFor(threadB, "credential-b", "session-b");
      const { handler } = yield* handlerFor(services, {
        enabled: true,
        servers: [readOnlyLogs],
      });
      yield* call(handler, "/mcp/up/logs", { bearer: "session-a" });
      yield* call(handler, "/mcp/up/logs", { bearer: "session-b" });

      const listed = yield* call(handler, "/mcp/up/logs", {
        bearer: "session-a",
        body: rpc("tools/list", 2),
        headers: { "mcp-session-id": "upstream-session" },
      });
      assert.strictEqual(listed.status, 200);
      const listPayload = JSON.parse(yield* Effect.promise(() => listed.text())) as {
        result: { tools: ReadonlyArray<{ name: string }> };
      };
      assert.deepStrictEqual(
        listPayload.result.tools.map((tool) => tool.name),
        ["echo"],
      );

      const allowed = yield* call(handler, "/mcp/up/logs", {
        bearer: "session-a",
        body: rpc("tools/call", 3, { name: "echo" }),
        headers: { "mcp-session-id": "upstream-session" },
      });
      assert.include(yield* Effect.promise(() => allowed.text()), '"text":"done"');

      // The thread's own switch is turned off, as the connector manager's revoke does. The
      // agent still holds the old tools/list entry, but its next direct call must not reach the
      // upstream. Thread B keeps its own switch and keeps working.
      threadToolOverrides.set(threadA, { mcpServers: { logs: false } });
      const hitsBeforeStaleCall = upstream.hits.length;
      const stale = yield* call(handler, "/mcp/up/logs", {
        bearer: "session-a",
        body: rpc("tools/call", 4, { name: "echo" }),
        headers: { "mcp-session-id": "upstream-session" },
      });
      assert.strictEqual(stale.status, 404);
      assert.strictEqual(upstream.hits.length, hitsBeforeStaleCall);

      const otherList = yield* call(handler, "/mcp/up/logs", {
        bearer: "session-b",
        body: rpc("tools/list", 5),
        headers: { "mcp-session-id": "upstream-session" },
      });
      assert.strictEqual(otherList.status, 200);
      const otherPayload = JSON.parse(yield* Effect.promise(() => otherList.text())) as {
        result: { tools: ReadonlyArray<{ name: string }> };
      };
      assert.deepStrictEqual(
        otherPayload.result.tools.map((tool) => tool.name),
        ["echo"],
      );
      const otherCall = yield* call(handler, "/mcp/up/logs", {
        bearer: "session-b",
        body: rpc("tools/call", 6, { name: "echo" }),
        headers: { "mcp-session-id": "upstream-session" },
      });
      assert.include(yield* Effect.promise(() => otherCall.text()), '"text":"done"');

      // Re-enabling works, then revoking the session credential is also enforced before any
      // upstream traffic, with thread B still unaffected.
      threadToolOverrides.set(threadA, { mcpServers: { logs: true } });
      const reenabled = yield* call(handler, "/mcp/up/logs", {
        bearer: "session-a",
        body: rpc("tools/call", 7, { name: "echo" }),
        headers: { "mcp-session-id": "upstream-session" },
      });
      assert.include(yield* Effect.promise(() => reenabled.text()), '"text":"done"');

      yield* gateway.revokeCredential("credential-a");
      const hitsBeforeRevokedCall = upstream.hits.length;
      const revoked = yield* call(handler, "/mcp/up/logs", {
        bearer: "session-a",
        body: rpc("tools/call", 8, { name: "echo" }),
        headers: { "mcp-session-id": "upstream-session" },
      });
      assert.strictEqual(revoked.status, 404);
      assert.strictEqual(upstream.hits.length, hitsBeforeRevokedCall);

      const stillWorks = yield* call(handler, "/mcp/up/logs", {
        bearer: "session-b",
        body: rpc("tools/call", 9, { name: "echo" }),
        headers: { "mcp-session-id": "upstream-session" },
      });
      assert.include(yield* Effect.promise(() => stillWorks.text()), '"text":"done"');
      threadToolOverrides.delete(threadA);
      threadToolOverrides.delete(threadB);
    }).pipe(Effect.scoped),
);
