// @effect-diagnostics nodeBuiltinImport:off - temp directories hold the controller's state files.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import { describe, expect, it, vi } from "vite-plus/test";
import * as Effect from "effect/Effect";
import { DateTime } from "effect";
import {
  type DesktopUpdateState,
  type OrchestrationProjectShell,
  type OrchestrationV2AppThread,
  type OrchestrationV2Command,
  type OrchestrationV2ThreadProjection,
  type ServerProvider,
  ThreadId,
} from "@t3tools/contracts";

import {
  assertModelAvailable,
  clampMusePort,
  isTailscaleIpv4,
  makeMuseControllerCore,
  makeMuseGateway,
  mapCapabilities,
  mapMuseUpdateStatus,
  mapRecentActivity,
  mapThreadProgress,
  redactAuditLine,
} from "./MuseController.ts";
import { MuseGatewayError, type MuseGateway } from "./MuseHttp.ts";

const provider = (partial: {
  instanceId: string;
  driver: string;
  displayName?: string;
  models: ReadonlyArray<{ slug: string; name: string; capabilities?: unknown }>;
  usageLimits?: unknown;
}): ServerProvider =>
  ({
    instanceId: partial.instanceId,
    driver: partial.driver,
    displayName: partial.displayName,
    models: partial.models,
    usageLimits: partial.usageLimits,
  }) as unknown as ServerProvider;

const projection = (input: {
  status: string;
  ordinal: number;
  requests?: ReadonlyArray<{ status: string; kind: string }>;
  messages?: ReadonlyArray<string>;
}): OrchestrationV2ThreadProjection => {
  const now = DateTime.nowUnsafe();
  const messages = (input.messages ?? []).map((text, index) => ({
    id: `message-${index + 1}`,
    threadId: "thread-1",
    role: "user" as const,
    text,
    attachments: [],
    streaming: false,
    createdBy: "user" as const,
    creationSource: "web" as const,
    createdAt: now,
    updatedAt: now,
  }));
  return {
    thread: {
      id: ThreadId.make("thread-1"),
      projectId: "project-1",
      title: "Thread 1",
      archivedAt: null,
      deletedAt: null,
      modelSelection: { instanceId: "codex", model: "gpt" },
    },
    runs: [
      {
        id: "run-1",
        status: input.status,
        ordinal: input.ordinal,
        providerInstanceId: "codex",
        modelSelection: { instanceId: "codex", model: "gpt" },
        userMessageId: messages[0]?.id ?? "message-1",
        queuePosition: input.status === "queued" ? 1 : null,
      },
    ],
    runtimeRequests: (input.requests ?? []).map((request, index) => ({
      id: `req-${index}`,
      status: request.status,
      kind: request.kind,
    })),
    messages,
  } as unknown as OrchestrationV2ThreadProjection;
};

describe("MuseController pure mapping", () => {
  it("lists native and Magpie-split providers as separate entries with usage honesty", () => {
    const capabilities = mapCapabilities({
      shells: [
        {
          id: "project-1",
          title: "Project",
          workspaceRoot: "C:/p",
        } as unknown as OrchestrationProjectShell,
      ],
      providers: [
        provider({ instanceId: "codex", driver: "codex", models: [{ slug: "gpt", name: "GPT" }] }),
        provider({
          instanceId: "antigravity",
          driver: "antigravity",
          models: [{ slug: "gemini", name: "Gemini" }],
        }),
        provider({
          instanceId: "magpie:codearts",
          driver: "magpie",
          displayName: "CodeArts",
          models: [{ slug: "codearts-1", name: "CodeArts" }],
          usageLimits: { windows: [] },
        }),
      ],
    });
    expect(capabilities.projects).toEqual([
      { projectId: "project-1", title: "Project", workspaceRoot: "C:/p" },
    ]);
    expect(capabilities.providers.map((entry) => entry.providerInstanceId)).toEqual([
      "codex",
      "antigravity",
      "magpie:codearts",
    ]);
    expect(
      capabilities.providers.find((entry) => entry.providerInstanceId === "codex")?.usageLimits,
    ).toBe("unavailable");
    expect(
      capabilities.providers.find((entry) => entry.providerInstanceId === "magpie:codearts")
        ?.usageLimits,
    ).toBe("available");
  });

  it("keeps model options in read progress", () => {
    const withOptions = {
      ...projection({ status: "running", ordinal: 1 }),
      thread: {
        ...projection({ status: "running", ordinal: 1 }).thread,
        modelSelection: {
          instanceId: "codex",
          model: "gpt",
          options: [{ id: "reasoningEffort", value: "max" }],
        },
      },
    } as unknown as OrchestrationV2ThreadProjection;
    expect(mapThreadProgress("thread-1", withOptions).modelSelection).toMatchObject({
      options: [{ id: "reasoningEffort", value: "max" }],
    });
  });

  it("exposes model option descriptors in capabilities", () => {
    const descriptor = {
      id: "reasoningEffort",
      label: "Reasoning effort",
      type: "select" as const,
      options: [
        { id: "low", label: "Low" },
        { id: "max", label: "Max", isDefault: true },
      ],
    };
    const capabilities = mapCapabilities({
      shells: [],
      providers: [
        provider({
          instanceId: "magpie:codearts",
          driver: "magpie",
          models: [
            {
              slug: "codearts-deepseek",
              name: "DeepSeek",
              capabilities: { optionDescriptors: [descriptor] },
            },
          ],
        }),
      ],
    });
    expect(capabilities.providers[0]?.models[0]?.optionDescriptors).toEqual([descriptor]);
  });

  it("publishes the switch-model client command in capabilities", () => {
    const capabilities = mapCapabilities({ shells: [], providers: [] });
    expect(capabilities.commands).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "upload-attachment",
          method: "POST",
          path: "/muse/v1/attachments",
        }),
        expect.objectContaining({
          name: "upload-folder",
          method: "POST",
          path: "/muse/v1/attachments",
        }),
        expect.objectContaining({
          name: "switch-model",
          method: "POST",
          path: "/muse/v1/threads/THREAD/switch-model",
          usage:
            "switch-model THREAD --provider ID --model MODEL --model-options JSON [--message TEXT] [--attachments JSON]",
        }),
      ]),
    );
  });

  it("maps desktop update state into the Muse update status", () => {
    const state = {
      enabled: true,
      status: "downloading",
      channel: "latest",
      currentVersion: "1.2.3",
      hostArch: "x64",
      appArch: "x64",
      runningUnderArm64Translation: false,
      availableVersion: "1.2.4",
      downloadedVersion: null,
      releaseNotes: [],
      omittedReleaseCount: 0,
      downloadPercent: 42,
      checkedAt: "2026-12-10T00:00:00.000Z",
      message: null,
      errorContext: null,
      canRetry: false,
    } as DesktopUpdateState;
    expect(mapMuseUpdateStatus({ available: true, state, fallbackVersion: "1.0.0" })).toEqual({
      supported: true,
      currentVersion: "1.2.3",
      status: "downloading",
      updateAvailable: true,
      availableVersion: "1.2.4",
      downloadedVersion: null,
      downloadPercent: 42,
      checkedAt: "2026-12-10T00:00:00.000Z",
      message: null,
    });
    expect(
      mapMuseUpdateStatus({ available: false, state: null, fallbackVersion: "1.0.0" }),
    ).toEqual({
      supported: false,
      currentVersion: "1.0.0",
      status: "unavailable",
      updateAvailable: false,
      availableVersion: null,
      downloadedVersion: null,
      downloadPercent: null,
      checkedAt: null,
      message: null,
    });
  });

  it("rejects unknown providers and models with the selectable ones as a hint", () => {
    const providers = [
      provider({
        instanceId: "codex",
        driver: "codex",
        models: [
          { slug: "gpt", name: "GPT" },
          { slug: "gpt-mini", name: "GPT mini" },
        ],
      }),
    ];
    expect(assertModelAvailable(providers, "codex", "gpt")).toEqual({ ok: true });
    const missingProvider = assertModelAvailable(providers, "claude", "gpt");
    expect(missingProvider.ok).toBe(false);
    if (!missingProvider.ok) {
      expect(missingProvider.error.code).toBe("providerUnavailable");
      expect(missingProvider.error.hint).toContain("codex");
    }
    const missingModel = assertModelAvailable(providers, "codex", "nope");
    expect(missingModel.ok).toBe(false);
    if (!missingModel.ok) {
      expect(missingModel.error.code).toBe("modelUnavailable");
      expect(missingModel.error.hint).toContain("gpt-mini");
    }
  });

  it("maps runs, waiting states, errors and the latest message", () => {
    const running = mapThreadProgress(
      "thread-1",
      projection({ status: "running", ordinal: 2, messages: ["first", "second"] }),
    );
    expect(running).toMatchObject({
      threadId: "thread-1",
      projectId: "project-1",
      run: { status: "running", ordinal: 2 },
      waitingFor: null,
      error: null,
      latestMessage: "second",
    });
    expect(
      mapThreadProgress(
        "thread-1",
        projection({
          status: "waiting",
          ordinal: 1,
          requests: [{ status: "pending", kind: "permission" }],
        }),
      ).waitingFor,
    ).toBe("approval");
    expect(
      mapThreadProgress(
        "thread-1",
        projection({
          status: "waiting",
          ordinal: 1,
          requests: [{ status: "pending", kind: "user_input" }],
        }),
      ).waitingFor,
    ).toBe("input");
    expect(mapThreadProgress("thread-1", projection({ status: "failed", ordinal: 1 })).error).toBe(
      "The run failed.",
    );
  });

  it("reports title and visibility for deleted and archived threads", () => {
    const base = projection({ status: "completed", ordinal: 1 });
    expect(mapThreadProgress("thread-1", base)).toMatchObject({
      title: "Thread 1",
      archivedAt: null,
      deletedAt: null,
      visible: true,
    });
    const deleted = mapThreadProgress("thread-1", {
      ...base,
      thread: { ...base.thread, deletedAt: DateTime.nowUnsafe() },
    });
    expect(deleted.visible).toBe(false);
    expect(deleted.deletedAt).not.toBeNull();
    const archived = mapThreadProgress("thread-1", {
      ...base,
      thread: { ...base.thread, archivedAt: DateTime.nowUnsafe() },
    });
    expect(archived.visible).toBe(false);
    expect(archived.archivedAt).not.toBeNull();
  });

  it("audits only routing and outcome fields, never prompts or credentials", () => {
    const record = redactAuditLine(
      {
        action: "thread.create",
        threadId: "thread-1",
        model: "gpt",
        prompt: "secret prompt",
        attachments: ["/etc/passwd"],
        authorization: "Bearer token",
        apiKey: "sk-123",
        result: "accepted",
      },
      "2026-12-04T00:00:00.000Z",
    );
    expect(record).toEqual({
      ts: "2026-12-04T00:00:00.000Z",
      action: "thread.create",
      threadId: "thread-1",
      model: "gpt",
      result: "accepted",
    });
    expect(JSON.stringify(record)).not.toContain("secret prompt");
    expect(JSON.stringify(record)).not.toContain("Bearer");
  });

  it("maps user and Muse operations without message text", () => {
    const at = DateTime.nowUnsafe();
    const thread = (id: string, title: string) =>
      ({
        id,
        projectId: "project-1",
        title,
        modelSelection: { instanceId: "codex", model: "gpt" },
        archivedAt: null,
        deletedAt: null,
        updatedAt: at,
      }) as unknown as import("@t3tools/contracts").OrchestrationV2AppThread;
    const events = [
      {
        sequence: 1,
        commandId: "command:muse:create-1",
        event: {
          id: "event-1",
          type: "thread.created",
          threadId: "thread-2",
          occurredAt: at,
          payload: thread("thread-2", "Muse thread"),
        },
      },
      {
        sequence: 2,
        commandId: "command:user-create-1",
        event: {
          id: "event-2",
          type: "thread.created",
          threadId: "thread-1",
          occurredAt: at,
          payload: thread("thread-1", "User thread"),
        },
      },
      {
        sequence: 3,
        commandId: "command:user-send-1",
        event: {
          id: "event-3",
          type: "message.updated",
          threadId: "thread-1",
          occurredAt: at,
          payload: {
            id: "message-1",
            role: "user",
            text: "SECRET MESSAGE BODY",
            createdAt: at,
            updatedAt: at,
          },
        },
      },
      {
        sequence: 4,
        commandId: "command:muse:switch-1",
        event: {
          id: "event-4",
          type: "thread.model-selection-updated",
          threadId: "thread-2",
          occurredAt: at,
          payload: {
            ...thread("thread-2", "Muse thread"),
            modelSelection: { instanceId: "codex", model: "gpt-native" },
          },
        },
      },
    ] as unknown as Parameters<typeof mapRecentActivity>[0]["events"];
    const result = mapRecentActivity({
      events,
      threads: [
        { thread: thread("thread-1", "User thread") },
        { thread: thread("thread-2", "Muse thread") },
      ],
      limit: 10,
    });
    expect(result.entries.map((entry) => [entry.action, entry.source])).toEqual(
      expect.arrayContaining([
        ["thread.create", "muse"],
        ["thread.create", "user"],
        ["thread.message", "user"],
        ["thread.switch-model", "muse"],
      ]),
    );
    expect(JSON.stringify(result)).not.toContain("SECRET MESSAGE BODY");
    expect(result.entries.find((entry) => entry.action === "thread.switch-model")).toMatchObject({
      threadTitle: "Muse thread",
      modelSelection: { instanceId: "codex", model: "gpt-native" },
    });
  });

  it("clamps ports and only recognises Tailscale 100.64/10 addresses", () => {
    expect(clampMusePort(3426)).toBe(3426);
    expect(clampMusePort(-1)).toBe(3426);
    expect(clampMusePort(70000)).toBe(3426);
    expect(isTailscaleIpv4("100.101.2.3")).toBe(true);
    expect(isTailscaleIpv4("100.64.0.1")).toBe(true);
    expect(isTailscaleIpv4("100.128.0.1")).toBe(false);
    expect(isTailscaleIpv4("0.0.0.0")).toBe(false);
    expect(isTailscaleIpv4("192.168.1.5")).toBe(false);
  });
});

describe("MuseController listener binding", () => {
  const tempDir = () => NodePath.join(NodeOS.tmpdir(), `muse-${NodeCrypto.randomUUID()}`);

  it("refuses to bind when no Tailscale address exists, and never falls back to 0.0.0.0", async () => {
    const bind = vi.fn(async () => undefined);
    const core = makeMuseControllerCore({
      stateDir: tempDir(),
      gateway: unusedGateway(),
      pickAddress: () => undefined,
      bind,
    });
    // oxlint-disable-next-line t3code/no-manual-effect-runtime-in-tests -- exercises the controller core directly
    const status = await Effect.runPromise(core.configure({ enabled: true }));
    expect(bind).not.toHaveBeenCalled();
    expect(status.listening).toBe(false);
    expect(status.enabled).toBe(true);
    expect(status.error).toContain("Tailscale");
  });

  it("rejects a non-Tailscale address even if one is returned", async () => {
    const bind = vi.fn(async () => undefined);
    const core = makeMuseControllerCore({
      stateDir: tempDir(),
      gateway: unusedGateway(),
      pickAddress: () => "0.0.0.0",
      bind,
    });
    // oxlint-disable-next-line t3code/no-manual-effect-runtime-in-tests -- exercises the controller core directly
    const status = await Effect.runPromise(core.configure({ enabled: true }));
    expect(bind).not.toHaveBeenCalled();
    expect(status.listening).toBe(false);
    expect(status.error).toContain("Tailscale");
  });

  it("binds the Tailscale address on enable and closes it on disable", async () => {
    const bound: Array<{ address: string; port: number }> = [];
    const unbind = vi.fn(async () => undefined);
    const core = makeMuseControllerCore({
      stateDir: tempDir(),
      gateway: unusedGateway(),
      pickAddress: () => "100.101.2.3",
      bind: async (address, port) => {
        bound.push({ address, port });
      },
      unbind,
    });
    // oxlint-disable-next-line t3code/no-manual-effect-runtime-in-tests -- exercises the controller core directly
    const enabled = await Effect.runPromise(core.configure({ enabled: true }));
    expect(bound).toEqual([{ address: "100.101.2.3", port: 3426 }]);
    expect(enabled).toMatchObject({ enabled: true, listening: true, address: "100.101.2.3" });
    // oxlint-disable-next-line t3code/no-manual-effect-runtime-in-tests -- exercises the controller core directly
    const disabled = await Effect.runPromise(core.configure({ enabled: false }));
    expect(unbind).toHaveBeenCalledTimes(1);
    expect(disabled).toMatchObject({ enabled: false, listening: false });
    expect(disabled.address).toBeUndefined();
  });

  it("detects two consecutive failed health probes and rebinds the listener", async () => {
    const bound: Array<{ address: string; port: number }> = [];
    let probes = 0;
    const core = makeMuseControllerCore({
      stateDir: tempDir(),
      gateway: unusedGateway(),
      pickAddress: () => "100.101.2.3",
      bind: async (address, port) => {
        bound.push({ address, port });
      },
      unbind: async () => undefined,
      probe: async () => {
        probes += 1;
        return probes > 2;
      },
      selfCheckIntervalMs: 0,
    });
    // oxlint-disable-next-line t3code/no-manual-effect-runtime-in-tests -- exercises the controller core directly
    await Effect.runPromise(core.configure({ enabled: true }));
    await core.checkHealth();
    // oxlint-disable-next-line t3code/no-manual-effect-runtime-in-tests -- exercises the controller core directly
    expect(await Effect.runPromise(core.status())).toMatchObject({ reachable: false });
    await core.checkHealth();
    // oxlint-disable-next-line t3code/no-manual-effect-runtime-in-tests -- exercises the controller core directly
    const recovered = await Effect.runPromise(core.status());
    expect(bound).toHaveLength(2);
    expect(recovered.recoveredAt).toBeDefined();
    await core.checkHealth();
    // oxlint-disable-next-line t3code/no-manual-effect-runtime-in-tests -- exercises the controller core directly
    expect(await Effect.runPromise(core.status())).toMatchObject({ reachable: true });
    await core.shutdown();
  });

  it("rebinds the listener when the Tailscale address changes", async () => {
    let address = "100.101.2.3";
    const bound: Array<{ address: string; port: number }> = [];
    const core = makeMuseControllerCore({
      stateDir: tempDir(),
      gateway: unusedGateway(),
      pickAddress: () => address,
      bind: async (nextAddress, port) => {
        bound.push({ address: nextAddress, port });
      },
      unbind: async () => undefined,
      probe: async () => true,
      selfCheckIntervalMs: 0,
    });
    // oxlint-disable-next-line t3code/no-manual-effect-runtime-in-tests -- exercises the controller core directly
    await Effect.runPromise(core.configure({ enabled: true }));
    address = "100.101.2.4";
    await core.checkHealth();
    // oxlint-disable-next-line t3code/no-manual-effect-runtime-in-tests -- exercises the controller core directly
    const status = await Effect.runPromise(core.status());
    expect(bound.map((entry) => entry.address)).toEqual(["100.101.2.3", "100.101.2.4"]);
    expect(status).toMatchObject({
      address: "100.101.2.4",
      addressChangedFrom: "100.101.2.3",
      listening: true,
    });
    await core.shutdown();
  });

  it("reports a port conflict as a distinct failure kind", async () => {
    const core = makeMuseControllerCore({
      stateDir: tempDir(),
      gateway: unusedGateway(),
      pickAddress: () => "100.101.2.3",
      bind: async () => {
        const cause = new Error("listen EADDRINUSE: address already in use");
        (cause as Error & { code?: string }).code = "EADDRINUSE";
        throw cause;
      },
      selfCheckIntervalMs: 0,
    });
    // oxlint-disable-next-line t3code/no-manual-effect-runtime-in-tests -- exercises the controller core directly
    const status = await Effect.runPromise(core.configure({ enabled: true }));
    expect(status).toMatchObject({
      listening: false,
      lastFailureKind: "portInUse",
    });
    expect(status.lastFailureMessage).toContain("EADDRINUSE");
  });

  it("shows a port change so Muse can update its target", async () => {
    const core = makeMuseControllerCore({
      stateDir: tempDir(),
      gateway: unusedGateway(),
      pickAddress: () => "100.101.2.3",
      bind: async () => undefined,
      unbind: async () => undefined,
      selfCheckIntervalMs: 0,
    });
    // oxlint-disable-next-line t3code/no-manual-effect-runtime-in-tests -- exercises the controller core directly
    await Effect.runPromise(core.configure({ enabled: true, port: 3426 }));
    // oxlint-disable-next-line t3code/no-manual-effect-runtime-in-tests -- exercises the controller core directly
    const status = await Effect.runPromise(core.configure({ enabled: true, port: 3500 }));
    expect(status).toMatchObject({ port: 3500, portChangedFrom: 3426 });
    await core.shutdown();
  });
});

describe("MuseController persisted enabled preference", () => {
  const tempDir = () => NodePath.join(NodeOS.tmpdir(), `muse-persist-${NodeCrypto.randomUUID()}`);
  const writePersisted = (dir: string, record: object) => {
    NodeFS.mkdirSync(NodePath.join(dir, "muse"), { recursive: true });
    NodeFS.writeFileSync(
      NodePath.join(dir, "muse", "muse-controller.json"),
      `${JSON.stringify(record, null, 2)}\n`,
      "utf8",
    );
  };

  it("auto-starts a previously enabled controller on creation", async () => {
    const dir = tempDir();
    writePersisted(dir, { enabled: true });
    const bound: Array<{ address: string; port: number }> = [];
    let resolveBound!: () => void;
    const boundPromise = new Promise<void>((resolve) => {
      resolveBound = resolve;
    });
    const core = makeMuseControllerCore({
      stateDir: dir,
      gateway: unusedGateway(),
      pickAddress: () => "100.101.2.3",
      bind: async (address, port) => {
        bound.push({ address, port });
        resolveBound();
      },
      unbind: async () => undefined,
    });
    await boundPromise;
    // oxlint-disable-next-line t3code/no-manual-effect-runtime-in-tests -- exercises the controller core directly
    const status = await Effect.runPromise(core.status());
    expect(bound).toEqual([{ address: "100.101.2.3", port: 3426 }]);
    expect(status).toMatchObject({
      enabled: true,
      listening: true,
      address: "100.101.2.3",
      port: 3426,
    });
    await core.shutdown();
    NodeFS.rmSync(dir, { recursive: true, force: true });
  });

  it("persists a manual disable so the next launch stays disabled", async () => {
    const dir = tempDir();
    const first = makeMuseControllerCore({
      stateDir: dir,
      gateway: unusedGateway(),
      pickAddress: () => "100.101.2.3",
      bind: async () => undefined,
      unbind: async () => undefined,
    });
    // oxlint-disable-next-line t3code/no-manual-effect-runtime-in-tests -- exercises the controller core directly
    await Effect.runPromise(first.configure({ enabled: true }));
    // oxlint-disable-next-line t3code/no-manual-effect-runtime-in-tests -- exercises the controller core directly
    await Effect.runPromise(first.configure({ enabled: false }));
    const bind = vi.fn(async () => undefined);
    const second = makeMuseControllerCore({
      stateDir: dir,
      gateway: unusedGateway(),
      pickAddress: () => "100.101.2.3",
      bind,
    });
    await Promise.resolve();
    // oxlint-disable-next-line t3code/no-manual-effect-runtime-in-tests -- exercises the controller core directly
    const status = await Effect.runPromise(second.status());
    expect(bind).not.toHaveBeenCalled();
    expect(status).toMatchObject({ enabled: false, listening: false });
    NodeFS.rmSync(dir, { recursive: true, force: true });
  });

  it("surfaces an auto-start failure in status without crashing", async () => {
    const dir = tempDir();
    writePersisted(dir, { enabled: true });
    const core = makeMuseControllerCore({
      stateDir: dir,
      gateway: unusedGateway(),
      pickAddress: () => undefined,
      bind: async () => undefined,
    });
    // oxlint-disable-next-line t3code/no-manual-effect-runtime-in-tests -- exercises the controller core directly
    const status = await Effect.runPromise(core.status());
    expect(status.enabled).toBe(true);
    expect(status.listening).toBe(false);
    expect(status.error).toContain("Tailscale");
    NodeFS.rmSync(dir, { recursive: true, force: true });
  });
});

describe("MuseGateway against fake services", () => {
  const runEffect = <A, E>(effect: Effect.Effect<A, E, never>): Promise<A> =>
    // oxlint-disable-next-line t3code/no-manual-effect-runtime-in-tests -- gateway is a Promise boundary
    Effect.runPromise(effect);

  const providers = [
    provider({
      instanceId: "codex",
      driver: "codex",
      models: [{ slug: "gpt", name: "GPT" }],
    }),
  ];

  it("creates a full-access thread with the requested provider and model", async () => {
    const launched: Array<unknown> = [];
    const gateway = makeMuseGateway({
      runEffect,
      listProjects: () => Effect.succeed([]),
      listProviders: Effect.succeed(providers),
      launch: (input) => {
        launched.push(input);
        return Effect.succeed({ threadId: ThreadId.make("thread-1") });
      },
      getThreadProjection: () => Effect.succeed(projection({ status: "running", ordinal: 1 })),
      dispatch: () => Effect.void,
      interrupt: () => Effect.void,
    });
    const result = await gateway.createThread({
      clientRequestId: "client-request-1",
      projectId: "project-1",
      title: "Task",
      providerInstanceId: "codex",
      model: "gpt",
      runtimeMode: "full-access",
      interactionMode: "default",
      message: "hi",
      attachments: [],
    });
    expect(result.threadId).toBe("thread-1");
    expect(launched[0]).toMatchObject({
      title: "Task",
      runtimeMode: "full-access",
      workspaceStrategy: { type: "root" },
      modelSelection: { instanceId: "codex", model: "gpt" },
      createdBy: "user",
      creationSource: "mcp",
    });
  });

  it("lists every project and thread with model, run status and visibility", async () => {
    const gateway = makeMuseGateway({
      runEffect,
      listProjects: () =>
        Effect.succeed([{ id: "project-1", title: "Project", workspaceRoot: "C:/p" } as never]),
      listProviders: Effect.succeed([]),
      listAllThreads: () =>
        Effect.succeed([
          {
            thread: {
              id: "thread-1",
              projectId: "project-1",
              title: "Archived thread",
              modelSelection: { instanceId: "codex", model: "gpt" },
              archivedAt: DateTime.nowUnsafe(),
              deletedAt: null,
              updatedAt: DateTime.nowUnsafe(),
            },
            latestRun: { status: "completed", ordinal: 3 },
          } as never,
        ]),
      launch: () => Effect.die("list test never launches"),
      getThreadProjection: () => Effect.die("list test never reads a projection"),
      dispatch: () => Effect.void,
      interrupt: () => Effect.void,
    });

    const result = await gateway.listThreads();
    expect(result.projects).toEqual([
      { projectId: "project-1", title: "Project", workspaceRoot: "C:/p" },
    ]);
    expect(result.threads[0]).toMatchObject({
      threadId: "thread-1",
      projectId: "project-1",
      projectTitle: "Project",
      title: "Archived thread",
      modelSelection: { instanceId: "codex", model: "gpt" },
      runStatus: "completed",
      visible: false,
    });
    expect(result.threads[0]?.archivedAt).not.toBeNull();
  });

  it("lists windows with title, status, visibility and the current window", async () => {
    const thread = (input: {
      readonly id: string;
      readonly title: string;
      readonly openedAt?: number;
      readonly lastVisitedAt?: DateTime.Utc | null;
      readonly archivedAt?: DateTime.Utc | null;
    }) =>
      ({
        id: input.id,
        projectId: "project-1",
        title: input.title,
        modelSelection: null,
        archivedAt: input.archivedAt ?? null,
        deletedAt: null,
        updatedAt: DateTime.makeUnsafe(10_000),
        lastVisitedAt: input.lastVisitedAt ?? null,
        ...(input.openedAt === undefined
          ? {}
          : { opens: { openedAt: input.openedAt, score: 1, picks: [] } }),
      }) as unknown as OrchestrationV2AppThread;

    const gateway = makeMuseGateway({
      runEffect,
      listProjects: () =>
        Effect.succeed([{ id: "project-1", title: "Project", workspaceRoot: "C:/p" } as never]),
      listProviders: Effect.succeed([]),
      listAllThreads: () =>
        Effect.succeed([
          {
            thread: thread({
              id: "thread-1",
              title: "First window",
              openedAt: 1_000,
              lastVisitedAt: DateTime.makeUnsafe(500_000),
            }),
            latestRun: { status: "completed", ordinal: 1 },
          },
          {
            thread: thread({
              id: "thread-2",
              title: "Second window",
              openedAt: 3_000,
              lastVisitedAt: DateTime.makeUnsafe(2_000),
            }),
            latestRun: { status: "running", ordinal: 2 },
          },
          {
            thread: thread({
              id: "thread-3",
              title: "Archived window",
              archivedAt: DateTime.nowUnsafe(),
            }),
            latestRun: null,
          },
        ]),
      launch: () => Effect.die("window list test never launches"),
      getThreadProjection: () => Effect.die("window list test never reads a projection"),
      dispatch: () => Effect.void,
      interrupt: () => Effect.void,
    });

    const result = await gateway.listWindows();
    expect(result.projects).toEqual([
      { projectId: "project-1", title: "Project", workspaceRoot: "C:/p" },
    ]);
    expect(result.currentWindowId).toBe("thread-2");
    expect(result.windows.find((window) => window.threadId === "thread-2")).toMatchObject({
      projectTitle: "Project",
      title: "Second window",
      runStatus: "running",
      visible: true,
      current: true,
      lastOpenedAt: DateTime.formatIso(DateTime.makeUnsafe(3_000)),
    });
    expect(result.windows.find((window) => window.threadId === "thread-1")?.current).toBe(false);
    expect(result.windows.find((window) => window.threadId === "thread-3")).toMatchObject({
      visible: false,
      current: false,
    });
    expect((await gateway.currentWindow())?.threadId).toBe("thread-2");
  });

  it("falls back to the latest visit when no window reports an open time", async () => {
    const gateway = makeMuseGateway({
      runEffect,
      listProjects: () => Effect.succeed([]),
      listProviders: Effect.succeed([]),
      listAllThreads: () =>
        Effect.succeed([
          {
            thread: {
              id: "thread-1",
              projectId: "project-1",
              title: "Visited window",
              modelSelection: null,
              archivedAt: null,
              deletedAt: null,
              updatedAt: DateTime.makeUnsafe(10_000),
              lastVisitedAt: DateTime.makeUnsafe(4_000),
            } as unknown as OrchestrationV2AppThread,
            latestRun: null,
          },
        ]),
      launch: () => Effect.die("window list test never launches"),
      getThreadProjection: () => Effect.die("window list test never reads a projection"),
      dispatch: () => Effect.void,
      interrupt: () => Effect.void,
    });

    expect((await gateway.currentWindow())?.threadId).toBe("thread-1");
  });

  it("saves requested model options and passes them to launch", async () => {
    const launched: Array<unknown> = [];
    const gatewayWithOptions = makeMuseGateway({
      runEffect,
      listProjects: () => Effect.succeed([]),
      listProviders: Effect.succeed([
        provider({
          instanceId: "codex",
          driver: "codex",
          models: [
            {
              slug: "gpt",
              name: "GPT",
              capabilities: {
                optionDescriptors: [
                  {
                    id: "reasoningEffort",
                    label: "Reasoning effort",
                    type: "select",
                    options: [
                      { id: "low", label: "Low" },
                      { id: "max", label: "Max", isDefault: true },
                    ],
                  },
                ],
              },
            },
          ],
        }),
      ]),
      launch: (input) => {
        launched.push(input);
        return Effect.succeed({ threadId: ThreadId.make("thread-1") });
      },
      getThreadProjection: () => Effect.succeed(projection({ status: "running", ordinal: 1 })),
      dispatch: () => Effect.void,
      interrupt: () => Effect.void,
    });
    await gatewayWithOptions.createThread({
      clientRequestId: "client-request-1",
      projectId: "project-1",
      title: "Task",
      providerInstanceId: "codex",
      model: "gpt",
      modelOptions: [{ id: "reasoningEffort", value: "max" }],
      runtimeMode: "full-access",
      interactionMode: "default",
      message: "hi",
      attachments: [],
    });
    expect(launched[0]).toMatchObject({
      modelSelection: {
        instanceId: "codex",
        model: "gpt",
        options: [{ id: "reasoningEffort", value: "max" }],
      },
    });
  });

  it("keeps the existing model selection shape when options are omitted", async () => {
    const launched: Array<unknown> = [];
    const gatewayWithoutOptions = makeMuseGateway({
      runEffect,
      listProjects: () => Effect.succeed([]),
      listProviders: Effect.succeed(providers),
      launch: (input) => {
        launched.push(input);
        return Effect.succeed({ threadId: ThreadId.make("thread-1") });
      },
      getThreadProjection: () => Effect.succeed(projection({ status: "running", ordinal: 1 })),
      dispatch: () => Effect.void,
      interrupt: () => Effect.void,
    });
    await gatewayWithoutOptions.createThread({
      clientRequestId: "client-request-2",
      projectId: "project-1",
      title: "Task",
      providerInstanceId: "codex",
      model: "gpt",
      runtimeMode: "full-access",
      interactionMode: "default",
      message: "hi",
      attachments: [],
    });
    expect(launched[0]).toMatchObject({
      modelSelection: { instanceId: "codex", model: "gpt" },
    });
    expect(launched[0]).not.toHaveProperty("modelSelection.options");
  });

  it.each([
    ["unknown option", [{ id: "unknown", value: "max" }]],
    [
      "duplicate option",
      [
        { id: "reasoningEffort", value: "low" },
        { id: "reasoningEffort", value: "max" },
      ],
    ],
    ["invalid option value", [{ id: "reasoningEffort", value: "ultra" }]],
  ] as const)("rejects %s without launching", async (_label, modelOptions) => {
    let launches = 0;
    const modelWithOptions = provider({
      instanceId: "codex",
      driver: "codex",
      models: [
        {
          slug: "gpt",
          name: "GPT",
          capabilities: {
            optionDescriptors: [
              {
                id: "reasoningEffort",
                label: "Reasoning effort",
                type: "select",
                options: [
                  { id: "low", label: "Low" },
                  { id: "max", label: "Max" },
                ],
              },
            ],
          },
        },
      ],
    });
    const gatewayWithInvalidOptions = makeMuseGateway({
      runEffect,
      listProjects: () => Effect.succeed([]),
      listProviders: Effect.succeed([modelWithOptions]),
      launch: () => {
        launches += 1;
        return Effect.succeed({ threadId: ThreadId.make("thread-1") });
      },
      getThreadProjection: () => Effect.succeed(projection({ status: "running", ordinal: 1 })),
      dispatch: () => Effect.void,
      interrupt: () => Effect.void,
    });
    await expect(
      gatewayWithInvalidOptions.createThread({
        clientRequestId: "client-request-3",
        projectId: "project-1",
        title: "Task",
        providerInstanceId: "codex",
        model: "gpt",
        modelOptions,
        runtimeMode: "full-access",
        interactionMode: "default",
        message: "hi",
        attachments: [],
      }),
    ).rejects.toMatchObject({ code: "invalidModelOptions" });
    expect(launches).toBe(0);
  });

  it("refuses an unavailable model without launching", async () => {
    let launches = 0;
    const gateway = makeMuseGateway({
      runEffect,
      listProjects: () => Effect.succeed([]),
      listProviders: Effect.succeed(providers),
      launch: () => {
        launches += 1;
        return Effect.succeed({ threadId: ThreadId.make("thread-1") });
      },
      getThreadProjection: () => Effect.succeed(projection({ status: "running", ordinal: 1 })),
      dispatch: () => Effect.void,
      interrupt: () => Effect.void,
    });
    await expect(
      gateway.createThread({
        clientRequestId: "client-request-1",
        projectId: "project-1",
        title: "Task",
        providerInstanceId: "codex",
        model: "sonnet",
        runtimeMode: "full-access",
        interactionMode: "default",
        message: "hi",
        attachments: [],
      }),
    ).rejects.toBeInstanceOf(MuseGatewayError);
    expect(launches).toBe(0);
  });

  it("sends a message.dispatch command and interrupts by project", async () => {
    const commands: Array<{ type?: string }> = [];
    const interrupts: Array<{ projectId?: string; threadId?: string }> = [];
    const gateway = makeMuseGateway({
      runEffect,
      listProjects: () => Effect.succeed([]),
      listProviders: Effect.succeed(providers),
      launch: () => Effect.succeed({ threadId: ThreadId.make("thread-1") }),
      getThreadProjection: () =>
        Effect.succeed({
          thread: {
            id: ThreadId.make("thread-1"),
            projectId: "project-1",
            title: "Thread 1",
            archivedAt: null,
            deletedAt: null,
            modelSelection: null,
          },
          runs: [],
          runtimeRequests: [],
          messages: [],
        } as unknown as OrchestrationV2ThreadProjection),
      dispatch: (command) => {
        commands.push(command);
        return Effect.void;
      },
      interrupt: (input) => {
        interrupts.push(input);
        return Effect.void;
      },
    });
    await gateway.sendMessage("thread-1", "continue", []);
    expect(commands[0]).toMatchObject({ type: "message.dispatch", text: "continue" });
    expect(commands[1]).toMatchObject({ type: "thread.metadata.update" });
    await gateway.interrupt("thread-1");
    expect(interrupts[0]).toMatchObject({ projectId: "project-1", threadId: "thread-1" });
  });

  it("stores and discards pending attachments and forwards them on send", async () => {
    const commands: Array<OrchestrationV2Command> = [];
    const discarded: Array<string> = [];
    const gateway = makeMuseGateway({
      runEffect,
      listProjects: () => Effect.succeed([]),
      listProviders: Effect.succeed(providers),
      launch: () => Effect.succeed({ threadId: ThreadId.make("thread-1") }),
      getThreadProjection: () =>
        Effect.succeed({
          thread: {
            id: ThreadId.make("thread-1"),
            projectId: "project-1",
            title: "Thread 1",
            archivedAt: null,
            deletedAt: null,
            modelSelection: null,
          },
          runs: [],
          runtimeRequests: [],
          messages: [],
        } as unknown as OrchestrationV2ThreadProjection),
      dispatch: (command) => {
        commands.push(command);
        return Effect.void;
      },
      interrupt: () => Effect.void,
      storeAttachment: (file) =>
        Effect.succeed({
          type: file.type,
          id: "pending-test-1",
          name: file.name,
          mimeType: file.mimeType,
          sizeBytes: file.bytes.byteLength,
        } as never),
      discardAttachment: (attachmentId) =>
        Effect.sync(() => {
          discarded.push(attachmentId);
        }),
    });
    const stored = await gateway.storeAttachments([
      {
        type: "file",
        name: "review.txt",
        mimeType: "text/plain",
        bytes: new Uint8Array([1, 2, 3]),
      },
    ]);
    expect(stored).toEqual([
      {
        type: "file",
        id: "pending-test-1",
        name: "review.txt",
        mimeType: "text/plain",
        sizeBytes: 3,
      },
    ]);
    await gateway.discardAttachment("pending-test-1");
    expect(discarded).toEqual(["pending-test-1"]);
    await gateway.sendMessage("thread-1", "Review this", stored);
    expect(commands[0]).toMatchObject({
      type: "message.dispatch",
      text: "Review this",
      attachments: stored,
    });
  });

  it("restores a deleted thread before sending", async () => {
    const commands: Array<OrchestrationV2Command> = [];
    const base = projection({ status: "completed", ordinal: 1 });
    const deleted = {
      ...base,
      thread: {
        ...base.thread,
        title: "Deleted thread",
        archivedAt: null,
        deletedAt: DateTime.nowUnsafe(),
      },
    } as unknown as OrchestrationV2ThreadProjection;
    let current = deleted;
    const gateway = makeMuseGateway({
      runEffect,
      listProjects: () => Effect.succeed([]),
      listProviders: Effect.succeed(providers),
      launch: () => Effect.succeed({ threadId: ThreadId.make("thread-1") }),
      getThreadProjection: () => Effect.succeed(current),
      dispatch: (command) => {
        commands.push(command);
        if (command.type === "thread.restore") {
          current = { ...current, thread: { ...current.thread, deletedAt: null } };
        }
        return Effect.void;
      },
      interrupt: () => Effect.void,
    });

    await gateway.sendMessage("thread-1", "continue", []);

    expect(commands.map((command) => command.type)).toEqual([
      "thread.restore",
      "message.dispatch",
      "thread.metadata.update",
    ]);
    expect(commands[0]).toMatchObject({ title: "Muse 派发（已恢复）" });
    expect(commands[1]).toMatchObject({ type: "message.dispatch", text: "continue" });
  });

  it("refuses to send to an archived thread without dispatching", async () => {
    const commands: Array<{ type?: string }> = [];
    const base = projection({ status: "completed", ordinal: 1 });
    const archived = {
      ...base,
      thread: {
        ...base.thread,
        archivedAt: DateTime.nowUnsafe(),
        deletedAt: null,
      },
    } as unknown as OrchestrationV2ThreadProjection;
    const gateway = makeMuseGateway({
      runEffect,
      listProjects: () => Effect.succeed([]),
      listProviders: Effect.succeed(providers),
      launch: () => Effect.succeed({ threadId: ThreadId.make("thread-1") }),
      getThreadProjection: () => Effect.succeed(archived),
      dispatch: (command) => {
        commands.push(command);
        return Effect.void;
      },
      interrupt: () => Effect.void,
    });

    await expect(gateway.sendMessage("thread-1", "continue", [])).rejects.toMatchObject({
      code: "threadArchived",
      status: 409,
    });
    expect(commands).toEqual([]);
  });

  const reasoningDescriptor = (levels: ReadonlyArray<string>) => ({
    id: "reasoningEffort",
    label: "Reasoning effort",
    type: "select" as const,
    role: "reasoning" as const,
    options: levels.map((id) => ({ id, label: id })),
  });
  const switchProviders = [
    provider({
      instanceId: "codex",
      driver: "codex",
      models: [
        {
          slug: "gpt-native",
          name: "GPT",
          capabilities: { optionDescriptors: [reasoningDescriptor(["low", "high"])] },
        },
      ],
    }),
    provider({
      instanceId: "magpie-codearts",
      driver: "magpie",
      displayName: "CodeArts",
      models: [
        {
          slug: "deepseek-v4",
          name: "DeepSeek",
          capabilities: {
            optionDescriptors: [reasoningDescriptor(["low", "medium", "max", "ultra"])],
          },
        },
      ],
    }),
  ];

  function switchTestGateway(input: {
    readonly initial: OrchestrationV2ThreadProjection;
    readonly providers?: ReadonlyArray<ServerProvider>;
  }) {
    let current = input.initial;
    const commands: Array<OrchestrationV2Command> = [];
    const gateway = makeMuseGateway({
      runEffect,
      listProjects: () => Effect.succeed([]),
      listProviders: Effect.succeed(input.providers ?? switchProviders),
      launch: () => Effect.succeed({ threadId: ThreadId.make("thread-1") }),
      getThreadProjection: () => Effect.succeed(current),
      dispatch: (command) => {
        commands.push(command);
        if (command.type === "thread.restore") {
          current = {
            ...current,
            thread: { ...current.thread, deletedAt: null },
          };
        } else if (command.type === "thread.model-selection.set") {
          current = {
            ...current,
            thread: {
              ...current.thread,
              providerInstanceId: command.modelSelection.instanceId,
              modelSelection: command.modelSelection,
            },
          };
        } else if (command.type === "queued-run.edit") {
          current = {
            ...current,
            runs: current.runs.map((run) => {
              if (run.id !== command.runId) return run;
              const modelSelection = command.modelSelection ?? run.modelSelection;
              return {
                ...run,
                providerInstanceId: modelSelection.instanceId,
                modelSelection,
              };
            }),
            messages: current.messages.map((message) =>
              message.id === current.runs.find((run) => run.id === command.runId)?.userMessageId
                ? { ...message, text: command.text }
                : message,
            ),
          };
        } else if (command.type === "queued-run.cancel") {
          current = {
            ...current,
            runs: current.runs.map((run) =>
              run.id === command.runId ? { ...run, status: "cancelled", queuePosition: null } : run,
            ),
          };
        } else if (command.type === "message.dispatch" && command.modelSelection !== undefined) {
          const ordinal = (current.runs[current.runs.length - 1]?.ordinal ?? 0) + 1;
          current = {
            ...current,
            thread: {
              ...current.thread,
              providerInstanceId: command.modelSelection.instanceId,
              modelSelection: command.modelSelection,
            },
            runs: [
              ...current.runs,
              { status: "running", ordinal } as (typeof current.runs)[number],
            ],
            messages: [
              ...current.messages,
              {
                text: command.text,
                createdAt: DateTime.nowUnsafe(),
              } as (typeof current.messages)[number],
            ],
          };
        }
        return Effect.void;
      },
      interrupt: () => Effect.void,
    });
    return { gateway, commands, current: () => current };
  }

  it("switches provider, model and options and sends the redeploy message on the new model", async () => {
    const { gateway, commands } = switchTestGateway({
      initial: projection({ status: "completed", ordinal: 1, messages: ["Original request"] }),
    });

    const result = await gateway.switchModel({
      threadId: "thread-1",
      providerInstanceId: "magpie-codearts",
      model: "deepseek-v4",
      modelOptions: [{ id: "reasoningEffort", value: "max" }],
      message: "Redeploy the task",
    });

    expect(result).toMatchObject({
      threadId: "thread-1",
      projectId: "project-1",
      title: "Thread 1",
      visible: true,
      previousModelSelection: { instanceId: "codex", model: "gpt" },
      modelSelection: {
        instanceId: "magpie-codearts",
        model: "deepseek-v4",
        options: [{ id: "reasoningEffort", value: "max" }],
      },
      messageSent: true,
      run: { status: "running", ordinal: 2 },
      messageCount: 2,
      runCount: 2,
    });
    expect(commands.map((command) => command.type)).toEqual([
      "message.dispatch",
      "thread.metadata.update",
    ]);
    expect(commands[0]).toMatchObject({
      type: "message.dispatch",
      text: "Redeploy the task",
      modelSelection: {
        instanceId: "magpie-codearts",
        model: "deepseek-v4",
        options: [{ id: "reasoningEffort", value: "max" }],
      },
      dispatchMode: { type: "start_immediately" },
    });
  });

  it("switches a model without sending and keeps the existing run history", async () => {
    const { gateway, commands } = switchTestGateway({
      initial: projection({ status: "completed", ordinal: 4, messages: ["Earlier work"] }),
    });

    const result = await gateway.switchModel({
      threadId: "thread-1",
      providerInstanceId: "magpie-codearts",
      model: "deepseek-v4",
      modelOptions: [],
    });

    expect(result).toMatchObject({
      messageSent: false,
      modelSelection: { instanceId: "magpie-codearts", model: "deepseek-v4" },
      run: { status: "completed", ordinal: 4 },
      messageCount: 1,
      runCount: 1,
    });
    expect(result.modelSelection).not.toHaveProperty("options");
    expect(commands.map((command) => command.type)).toEqual(["thread.model-selection.set"]);
  });

  it.each([
    ["providerUnavailable", { providerInstanceId: "missing", model: "gpt-native" }],
    ["modelUnavailable", { providerInstanceId: "codex", model: "missing-model" }],
    [
      "invalidModelOptions",
      {
        providerInstanceId: "codex",
        model: "gpt-native",
        modelOptions: [{ id: "reasoningEffort", value: "ultra" }],
      },
    ],
    [
      "invalidModelOptions",
      {
        providerInstanceId: "magpie-codearts",
        model: "deepseek-v4",
        modelOptions: [{ id: "reasoningEffort", value: "high" }],
      },
    ],
  ] as const)("rejects %s without dispatching", async (code, input) => {
    const { gateway, commands } = switchTestGateway({
      initial: projection({ status: "completed", ordinal: 1 }),
    });
    await expect(
      gateway.switchModel({
        threadId: "thread-1",
        providerInstanceId: input.providerInstanceId,
        model: input.model,
        modelOptions: "modelOptions" in input ? input.modelOptions : [],
      }),
    ).rejects.toMatchObject({ code });
    expect(commands).toEqual([]);
  });

  it("retargets a queued run in place so its message runs exactly once on the new model", async () => {
    const initial = projection({ status: "queued", ordinal: 7, messages: ["Original request"] });
    const { gateway, commands, current } = switchTestGateway({ initial });

    const result = await gateway.switchModel({
      threadId: "thread-1",
      providerInstanceId: "magpie-codearts",
      model: "deepseek-v4",
      modelOptions: [{ id: "reasoningEffort", value: "max" }],
    });

    expect(result).toMatchObject({
      appliesTo: "queuedRun",
      switchedRunIds: ["run-1"],
      messageSent: false,
      messageCount: 1,
      runCount: 1,
      run: { status: "queued", ordinal: 7 },
    });
    expect(commands.map((command) => command.type)).toEqual([
      "queued-run.edit",
      "thread.model-selection.set",
    ]);
    expect(commands[0]).toMatchObject({
      type: "queued-run.edit",
      runId: "run-1",
      text: "Original request",
      modelSelection: {
        instanceId: "magpie-codearts",
        model: "deepseek-v4",
        options: [{ id: "reasoningEffort", value: "max" }],
      },
    });
    // No cancel plus re-enqueue: the same single queued message remains.
    expect(current().messages).toHaveLength(1);
    expect(current().messages[0]?.text).toBe("Original request");
    expect(current().runs).toHaveLength(1);
    expect(current().runs[0]?.status).toBe("queued");
  });

  it("switches a running thread without interrupting it and applies the model to the next turn", async () => {
    const initial = projection({ status: "running", ordinal: 7, messages: ["In flight"] });
    const { gateway, commands } = switchTestGateway({ initial });

    const result = await gateway.switchModel({
      threadId: "thread-1",
      providerInstanceId: "codex",
      model: "gpt-native",
      modelOptions: [{ id: "reasoningEffort", value: "high" }],
    });

    expect(result).toMatchObject({
      appliesTo: "nextTurn",
      switchedRunIds: [],
      messageSent: false,
      run: { status: "running", ordinal: 7 },
    });
    expect(commands.map((command) => command.type)).toEqual(["thread.model-selection.set"]);
  });

  it("switches a paused (waiting) thread so its resumed turn uses the new model", async () => {
    const initial = projection({ status: "waiting", ordinal: 3, messages: ["Need input"] });
    const { gateway, commands } = switchTestGateway({ initial });

    const result = await gateway.switchModel({
      threadId: "thread-1",
      providerInstanceId: "codex",
      model: "gpt-native",
      modelOptions: [],
    });

    expect(result).toMatchObject({ appliesTo: "nextTurn", run: { status: "waiting", ordinal: 3 } });
    expect(commands.map((command) => command.type)).toEqual(["thread.model-selection.set"]);
  });

  it("rejects a provider switch during an active run without interrupting or dispatching", async () => {
    const initial = projection({ status: "running", ordinal: 7, messages: ["In flight"] });
    const { gateway, commands } = switchTestGateway({ initial });

    await expect(
      gateway.switchModel({
        threadId: "thread-1",
        providerInstanceId: "magpie-codearts",
        model: "deepseek-v4",
        modelOptions: [],
      }),
    ).rejects.toMatchObject({
      code: "threadBusy",
      status: 409,
      details: { run: { status: "running", ordinal: 7 } },
    });
    expect(commands).toEqual([]);
  });

  it("cancels a queued run on interrupt instead of leaving it queued", async () => {
    const initial = projection({ status: "queued", ordinal: 7, messages: ["Original request"] });
    const { gateway, commands, current } = switchTestGateway({ initial });

    await gateway.interrupt("thread-1");

    expect(commands.map((command) => command.type)).toEqual(["queued-run.cancel"]);
    expect(commands[0]).toMatchObject({ type: "queued-run.cancel", runId: "run-1" });
    expect(current().runs[0]?.status).toBe("cancelled");
  });

  it("refuses to switch an archived thread without dispatching", async () => {
    const base = projection({ status: "completed", ordinal: 1 });
    const archived = {
      ...base,
      thread: { ...base.thread, archivedAt: DateTime.nowUnsafe() },
    } as unknown as OrchestrationV2ThreadProjection;
    const { gateway, commands } = switchTestGateway({ initial: archived });
    await expect(
      gateway.switchModel({
        threadId: "thread-1",
        providerInstanceId: "magpie-codearts",
        model: "deepseek-v4",
        modelOptions: [],
      }),
    ).rejects.toMatchObject({ code: "threadArchived", status: 409 });
    expect(commands).toEqual([]);
  });

  it("restores a deleted thread, then switches and sends in the same window", async () => {
    const base = projection({ status: "completed", ordinal: 1, messages: ["Old work"] });
    const deleted = {
      ...base,
      thread: { ...base.thread, deletedAt: DateTime.nowUnsafe() },
    } as unknown as OrchestrationV2ThreadProjection;
    const { gateway, commands } = switchTestGateway({ initial: deleted });

    const result = await gateway.switchModel({
      threadId: "thread-1",
      providerInstanceId: "magpie-codearts",
      model: "deepseek-v4",
      modelOptions: [{ id: "reasoningEffort", value: "max" }],
      message: "Continue after restore",
    });

    expect(commands.map((command) => command.type)).toEqual([
      "thread.restore",
      "message.dispatch",
      "thread.metadata.update",
    ]);
    expect(result).toMatchObject({
      visible: true,
      messageSent: true,
      run: { ordinal: 2 },
      messageCount: 2,
      runCount: 2,
    });
  });

  it("reports a busy state if a run starts between the idle check and dispatch", async () => {
    const initial = projection({ status: "completed", ordinal: 1 });
    let current = initial;
    const gateway = makeMuseGateway({
      runEffect,
      listProjects: () => Effect.succeed([]),
      listProviders: Effect.succeed(switchProviders),
      launch: () => Effect.succeed({ threadId: ThreadId.make("thread-1") }),
      getThreadProjection: () => Effect.succeed(current),
      dispatch: () => {
        current = projection({ status: "running", ordinal: 2 });
        return Effect.fail(new MuseGatewayError("sendFailed", "dispatch lost the race"));
      },
      interrupt: () => Effect.void,
    });

    await expect(
      gateway.switchModel({
        threadId: "thread-1",
        providerInstanceId: "magpie-codearts",
        model: "deepseek-v4",
        modelOptions: [],
      }),
    ).rejects.toMatchObject({
      code: "threadBusy",
      details: { run: { status: "running", ordinal: 2 } },
    });
  });

  it("reads a thread progress projection", async () => {
    const gateway = makeMuseGateway({
      runEffect,
      listProjects: () => Effect.succeed([]),
      listProviders: Effect.succeed(providers),
      launch: () => Effect.succeed({ threadId: ThreadId.make("thread-1") }),
      getThreadProjection: () =>
        Effect.succeed(projection({ status: "running", ordinal: 3, messages: ["done"] })),
      dispatch: () => Effect.void,
      interrupt: () => Effect.void,
    });
    const progress = await gateway.readThread("thread-1");
    expect(progress).toMatchObject({
      threadId: "thread-1",
      run: { status: "running", ordinal: 3 },
      latestMessage: "done",
    });
  });
});

function unusedGateway(): MuseGateway {
  return {
    capabilities: async () => ({ projects: [], providers: [], commands: [] }),
    listThreads: async () => ({ projects: [], threads: [] }),
    listWindows: async () => ({ projects: [], windows: [], currentWindowId: null }),
    currentWindow: async () => null,
    listActivity: async () => ({ entries: [] }),
    createThread: async () => ({ threadId: "thread-1" }),
    readThread: async () => ({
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
    }),
    sendMessage: async () => undefined,
    switchModel: async () => ({
      threadId: "thread-1",
      projectId: "project-1",
      title: "Thread 1",
      visible: true,
      previousModelSelection: null,
      modelSelection: { instanceId: "codex", model: "gpt" } as never,
      appliesTo: "immediate",
      switchedRunIds: [],
      messageSent: false,
      run: null,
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
  };
}
