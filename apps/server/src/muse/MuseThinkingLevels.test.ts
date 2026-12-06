import { DateTime } from "effect";
import * as Effect from "effect/Effect";
import { expect, it } from "vite-plus/test";
import {
  type OrchestrationV2ThreadProjection,
  type ProviderOptionDescriptor,
  type ServerProvider,
  ThreadId,
} from "@t3tools/contracts";

import { magpieReasoningOptionDescriptor } from "../provider/MagpieThinkingLevels.ts";
import { makeMuseGateway, mapCapabilities } from "./MuseController.ts";

const provider = (input: {
  instanceId: string;
  driver: string;
  models: ReadonlyArray<{ slug: string; name: string; capabilities?: unknown }>;
}): ServerProvider => ({ ...input }) as unknown as ServerProvider;

const descriptor = (levels: string[]): ProviderOptionDescriptor => ({
  id: "reasoningEffort",
  label: "Reasoning",
  type: "select",
  role: "reasoning",
  options: levels.map((level) => ({ id: level, label: level })),
});

const projection = (): OrchestrationV2ThreadProjection =>
  ({
    thread: {
      id: ThreadId.make("thread-1"),
      projectId: "project-1",
      modelSelection: { instanceId: "codex", model: "gpt" },
    },
    runs: [{ status: "running", ordinal: 1 }],
    runtimeRequests: [],
    messages: [{ text: "hi", createdAt: DateTime.nowUnsafe() }],
  }) as unknown as OrchestrationV2ThreadProjection;

const runEffect = <A, E>(effect: Effect.Effect<A, E, never>): Promise<A> =>
  // oxlint-disable-next-line t3code/no-manual-effect-runtime-in-tests -- gateway is a Promise boundary
  Effect.runPromise(effect);

function gatewayFor(providers: ReadonlyArray<ServerProvider>, launched: Array<unknown>) {
  return makeMuseGateway({
    runEffect,
    listProjects: () => Effect.succeed([]),
    listProviders: Effect.succeed(providers),
    launch: (input) => {
      launched.push(input);
      return Effect.succeed({ threadId: ThreadId.make("thread-1") });
    },
    getThreadProjection: () => Effect.succeed(projection()),
    dispatch: () => Effect.void,
    interrupt: () => Effect.void,
  });
}

function createInput(providerInstanceId: string, model: string, modelOptions?: unknown[]) {
  return {
    clientRequestId: "client-request",
    projectId: "project-1",
    title: "Task",
    providerInstanceId,
    model,
    ...(modelOptions ? { modelOptions } : {}),
    runtimeMode: "full-access" as const,
    interactionMode: "default" as const,
    message: "hi",
    attachments: [],
  };
}

const magpieLevels = ["low", "medium", "high", "xhigh", "max", "ultra"];

it("Muse picks Max when the Magpie model actually offers it", async () => {
  const launched: Array<unknown> = [];
  const gateway = gatewayFor(
    [
      provider({
        instanceId: "magpie-codex",
        driver: "codex",
        models: [
          {
            slug: "codex/gpt-6.2-sol",
            name: "GPT-6.2-Sol",
            capabilities: {
              optionDescriptors: [magpieReasoningOptionDescriptor(magpieLevels)],
            },
          },
        ],
      }),
    ],
    launched,
  );
  await gateway.createThread(createInput("magpie-codex", "codex/gpt-6.2-sol") as never);
  expect(launched[0]).toMatchObject({
    modelSelection: {
      instanceId: "magpie-codex",
      model: "codex/gpt-6.2-sol",
      options: [{ id: "reasoningEffort", value: "max" }],
    },
  });
});

it("Muse picks the highest native level the native model offers", async () => {
  const launched: Array<unknown> = [];
  const gateway = gatewayFor(
    [
      provider({
        instanceId: "codex",
        driver: "codex",
        models: [
          {
            slug: "gpt-native",
            name: "GPT",
            capabilities: { optionDescriptors: [descriptor(["low", "medium", "high"])] },
          },
        ],
      }),
    ],
    launched,
  );
  await gateway.createThread(createInput("codex", "gpt-native") as never);
  expect(launched[0]).toMatchObject({
    modelSelection: { options: [{ id: "reasoningEffort", value: "high" }] },
  });
});

it("Muse uses the top offered level even without Max, and never fabricates one", async () => {
  const launched: Array<unknown> = [];
  const gateway = gatewayFor(
    [
      provider({
        instanceId: "magpie-antigravity",
        driver: "codex",
        models: [
          {
            slug: "agy-cli/gemini",
            name: "Gemini",
            capabilities: { optionDescriptors: [descriptor(["low", "high", "ultra"])] },
          },
        ],
      }),
    ],
    launched,
  );
  await gateway.createThread(createInput("magpie-antigravity", "agy-cli/gemini") as never);
  expect(launched[0]).toMatchObject({
    modelSelection: { options: [{ id: "reasoningEffort", value: "ultra" }] },
  });
});

it("Muse keeps an explicitly requested level instead of overriding it", async () => {
  const launched: Array<unknown> = [];
  const gateway = gatewayFor(
    [
      provider({
        instanceId: "magpie-codearts",
        driver: "codex",
        models: [
          {
            slug: "codearts/kimi",
            name: "Kimi",
            capabilities: { optionDescriptors: [descriptor(magpieLevels)] },
          },
        ],
      }),
    ],
    launched,
  );
  await gateway.createThread(
    createInput("magpie-codearts", "codearts/kimi", [
      { id: "reasoningEffort", value: "low" },
    ]) as never,
  );
  expect(launched[0]).toMatchObject({
    modelSelection: { options: [{ id: "reasoningEffort", value: "low" }] },
  });
});

it("Muse adds no options when the model exposes no levels", async () => {
  const launched: Array<unknown> = [];
  const gateway = gatewayFor(
    [provider({ instanceId: "codex", driver: "codex", models: [{ slug: "gpt", name: "GPT" }] })],
    launched,
  );
  await gateway.createThread(createInput("codex", "gpt") as never);
  expect(launched[0]).not.toHaveProperty("modelSelection.options");
});

it("keeps native and Magpie model option sources independent", async () => {
  const native = provider({
    instanceId: "codex",
    driver: "codex",
    models: [
      {
        slug: "gpt-native",
        name: "GPT",
        capabilities: { optionDescriptors: [descriptor(["low", "high"])] },
      },
    ],
  });
  const magpie = provider({
    instanceId: "magpie-codex",
    driver: "codex",
    models: [
      {
        slug: "codex/gpt-6.2-sol",
        name: "GPT-6.2-Sol",
        capabilities: { optionDescriptors: [magpieReasoningOptionDescriptor(magpieLevels)] },
      },
    ],
  });
  const capabilities = mapCapabilities({ shells: [], providers: [native, magpie] });
  const nativeOptions = capabilities.providers.find((entry) => entry.providerInstanceId === "codex")
    ?.models[0]?.optionDescriptors?.[0];
  const magpieOptions = capabilities.providers.find(
    (entry) => entry.providerInstanceId === "magpie-codex",
  )?.models[0]?.optionDescriptors?.[0];
  expect(
    nativeOptions?.type === "select" ? nativeOptions.options.map((option) => option.id) : [],
  ).toEqual(["low", "high"]);
  expect(
    magpieOptions?.type === "select" ? magpieOptions.options.map((option) => option.id) : [],
  ).toEqual(magpieLevels);

  // A Magpie-only level is rejected on the native instance, and accepted on the Magpie one.
  let nativeLaunches = 0;
  const strictNative = makeMuseGateway({
    runEffect,
    listProjects: () => Effect.succeed([]),
    listProviders: Effect.succeed([native]),
    launch: () => {
      nativeLaunches += 1;
      return Effect.succeed({ threadId: ThreadId.make("thread-1") });
    },
    getThreadProjection: () => Effect.succeed(projection()),
    dispatch: () => Effect.void,
    interrupt: () => Effect.void,
  });
  await expect(
    strictNative.createThread(
      createInput("codex", "gpt-native", [{ id: "reasoningEffort", value: "max" }]) as never,
    ),
  ).rejects.toMatchObject({ code: "invalidModelOptions" });
  expect(nativeLaunches).toBe(0);

  const launched: Array<unknown> = [];
  const magpieGateway = gatewayFor([magpie], launched);
  await magpieGateway.createThread(
    createInput("magpie-codex", "codex/gpt-6.2-sol", [
      { id: "reasoningEffort", value: "ultra" },
    ]) as never,
  );
  expect(launched[0]).toMatchObject({
    modelSelection: { options: [{ id: "reasoningEffort", value: "ultra" }] },
  });
});
