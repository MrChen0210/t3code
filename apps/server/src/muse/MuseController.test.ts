// @effect-diagnostics nodeBuiltinImport:off - temp directories hold the controller's state files.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as NodeOS from "node:os";
import packageJson from "../../package.json" with { type: "json" };
import { describe, expect, it, vi } from "vite-plus/test";
import * as Effect from "effect/Effect";
import { DateTime } from "effect";
import {
  type OrchestrationProjectShell,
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
  makeMuseScreenshotStore,
  mapCapabilities,
  mapThreadProgress,
  museScreenshotFolderName,
  museScreenshotRoot,
  redactAuditLine,
  resolveMuseScreenshotFolder,
  resolveMuseScreenshotPath,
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
}): OrchestrationV2ThreadProjection =>
  ({
    thread: {
      id: ThreadId.make("thread-1"),
      projectId: "project-1",
      title: "Thread 1",
      archivedAt: null,
      deletedAt: null,
      modelSelection: { instanceId: "codex", model: "gpt" },
    },
    runs: [{ status: input.status, ordinal: input.ordinal }],
    runtimeRequests: (input.requests ?? []).map((request, index) => ({
      id: `req-${index}`,
      status: request.status,
      kind: request.kind,
    })),
    messages: (input.messages ?? []).map((text) => ({
      text,
      createdAt: DateTime.nowUnsafe(),
    })),
  }) as unknown as OrchestrationV2ThreadProjection;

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
          name: "switch-model",
          method: "POST",
          path: "/muse/v1/threads/THREAD/switch-model",
          usage:
            "switch-model THREAD --provider ID --model MODEL --model-options JSON [--message TEXT]",
        }),
      ]),
    );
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

describe("Muse screenshot folders and retention", () => {
  const tempRoot = () => NodePath.join(NodeOS.tmpdir(), `muse-shots-${NodeCrypto.randomUUID()}`);
  const png = Buffer.from("89504e470d0a1a0a", "hex");

  it("derives one dated folder per released development version", () => {
    expect(museScreenshotRoot("C:\\Users\\demo")).toBe("C:\\Users\\demo\\Desktop\\Muse\\截图");
    expect(museScreenshotFolderName("0.1.14-custom.20261207.73", "2026-12-08")).toBe(
      "2026-12-08-v73",
    );
    expect(museScreenshotFolderName("0.1.14-custom.20261207.72", "2026-12-08")).toBe(
      "2026-12-08-v72",
    );
  });

  it("saves, lists, and reads only inside the controlled version folder", async () => {
    const root = tempRoot();
    const store = makeMuseScreenshotStore({ root, version: "0.1.14-custom.20261207.73" });
    const path = await store.save("20261208T101010Z-verify.png", png);
    expect(NodePath.basename(NodePath.dirname(path))).toBe("2026-12-08-v73");
    const listing = await store.list();
    expect(listing).toMatchObject({
      root,
      folders: [
        {
          name: "2026-12-08-v73",
          version: "73",
          screenshots: [
            {
              fileName: "20261208T101010Z-verify.png",
              sizeBytes: png.byteLength,
            },
          ],
        },
      ],
    });
    const read = await store.read("2026-12-08-v73", "20261208T101010Z-verify.png");
    expect(read.imageBase64).toBe(png.toString("base64"));
    expect(read.version).toBe("73");
    NodeFS.rmSync(root, { recursive: true, force: true });
  });

  it("rejects traversal, drive-relative names, and non-version folders", () => {
    const root = tempRoot();
    expect(
      resolveMuseScreenshotPath({
        root,
        folder: "2026-12-08-v73",
        fileName: "..\\..\\secret.png",
      }),
    ).toBeNull();
    expect(
      resolveMuseScreenshotPath({ root, folder: "2026-12-08-v73", fileName: "C:evil.png" }),
    ).toBeNull();
    expect(
      resolveMuseScreenshotPath({ root, folder: "2026-12-08-v73", fileName: "not png.txt" }),
    ).toBeNull();
    expect(resolveMuseScreenshotFolder({ root, folder: "other" })).toBeNull();
    expect(resolveMuseScreenshotFolder({ root, folder: "..\\2026-12-08-v73" })).toBeNull();
  });

  it("keeps only the latest folder when the dedicated retention executor runs", async () => {
    const root = tempRoot();
    NodeFS.mkdirSync(NodePath.join(root, "2026-12-07-v72"), { recursive: true });
    NodeFS.writeFileSync(NodePath.join(root, "2026-12-07-v72", "20261207T090000Z-old.png"), png);
    const current = makeMuseScreenshotStore({ root, version: "0.1.14-custom.20261207.73" });
    await current.save("20261208T101010Z-verify.png", png);
    const core = makeMuseControllerCore({
      stateDir: NodePath.join(root, "state"),
      gateway: unusedGateway(),
      pickAddress: () => undefined,
      screenshotRoot: () => root,
    });
    // oxlint-disable-next-line t3code/no-manual-effect-runtime-in-tests -- retention runs outside Effect
    await Effect.runPromise(core.configure({ enabled: false }));
    const after = await core.deletePreviousScreenshots("2026-12-07-v72");
    expect(after.folders.map((folder) => folder.name)).toEqual(["2026-12-08-v73"]);
    expect(NodeFS.existsSync(NodePath.join(root, "2026-12-07-v72"))).toBe(false);
    NodeFS.rmSync(root, { recursive: true, force: true });
  });

  it("refuses to delete the current version or anything outside the screenshot root", async () => {
    const root = tempRoot();
    const core = makeMuseControllerCore({
      stateDir: NodePath.join(root, "state"),
      gateway: unusedGateway(),
      pickAddress: () => undefined,
      screenshotRoot: () => root,
    });
    // oxlint-disable-next-line t3code/no-manual-effect-runtime-in-tests -- retention refusal is plain control flow
    await Effect.runPromise(core.configure({ enabled: false }));
    await expect(core.deletePreviousScreenshots("../2026-12-07-v72")).rejects.toThrow(
      /outside the controlled screenshot folders/u,
    );
    await expect(
      core.deletePreviousScreenshots(museScreenshotFolderName(packageJson.version)),
    ).rejects.toThrow(/current version/u);
    NodeFS.rmSync(root, { recursive: true, force: true });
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
    await gateway.sendMessage("thread-1", "continue");
    expect(commands[0]).toMatchObject({ type: "message.dispatch", text: "continue" });
    expect(commands[1]).toMatchObject({ type: "thread.metadata.update" });
    await gateway.interrupt("thread-1");
    expect(interrupts[0]).toMatchObject({ projectId: "project-1", threadId: "thread-1" });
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

    await gateway.sendMessage("thread-1", "continue");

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

    await expect(gateway.sendMessage("thread-1", "continue")).rejects.toMatchObject({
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

  it.each(["queued", "running"] as const)(
    "rejects switching while a %s run owns the thread and returns its status",
    async (status) => {
      const initial = projection({ status, ordinal: 7 });
      const { gateway, commands } = switchTestGateway({ initial });
      await expect(
        gateway.switchModel({
          threadId: "thread-1",
          providerInstanceId: "magpie-codearts",
          model: "deepseek-v4",
          modelOptions: [],
          message: "Continue",
        }),
      ).rejects.toMatchObject({
        code: "threadBusy",
        status: 409,
        details: {
          threadId: "thread-1",
          run: { status, ordinal: 7 },
        },
      });
      expect(commands).toEqual([]);
    },
  );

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
      messageSent: false,
      run: null,
      messageCount: 0,
      runCount: 0,
    }),
    interrupt: async () => undefined,
    takeScreenshot: async () => ({
      version: "73",
      label: null,
      fileName: "20261208T101010Z-page.png",
      path: "C:\\screenshots\\2026-12-08-v73\\20261208T101010Z-page.png",
      sizeBytes: 8,
      createdAt: "2026-12-08T10:10:10.000Z",
      source: "thread",
      threadId: null,
      pageUrl: null,
      imageBase64: "cG5n",
    }),
    listScreenshots: async () => ({ root: "C:\\screenshots", folders: [] }),
    readScreenshot: async (input) => ({
      version: input.version,
      label: "page",
      fileName: input.fileName,
      path: "C:\\screenshots\\2026-12-08-v" + input.version + "\\" + input.fileName,
      sizeBytes: 8,
      createdAt: "2026-12-08T10:10:10.000Z",
      source: "thread",
      threadId: null,
      pageUrl: null,
      imageBase64: "cG5n",
    }),
  };
}
