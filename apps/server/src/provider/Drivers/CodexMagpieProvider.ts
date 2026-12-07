import {
  ProviderDriverKind,
  ProviderSetupError,
  type CodexSettings,
  type MagpieCodexSettings,
  type MagpieModel,
  type ServerProviderModel,
} from "@t3tools/contracts";
import * as ProviderHost from "@t3tools/provider-core/server/ProviderHost";
import { resolveProviderProbeTimeoutMs } from "@t3tools/provider-core/server/snapshotProbe";
import * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";
import type {
  ProviderDriverCreateInput,
  ProviderInstance,
} from "@t3tools/provider-core/server/driver";
import { mergeProviderInstanceEnvironment } from "@t3tools/provider-core/server/instanceEnvironment";
import { ChildProcessSpawner } from "effect/process";
import { withInstanceIdentity } from "@t3tools/provider-core/server/instanceIdentity";
import { makeManagedServerProvider } from "@t3tools/provider-core/server/managedProvider";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Hex from "effect/encoding/Hex";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as ServerConfig from "../../config.ts";
import { createCodexAdapterV2 } from "../../orchestration-v2/Adapters/CodexAdapterV2.ts";
import { makeCodexTextGeneration } from "../../textGeneration/CodexTextGeneration.ts";
import * as CodexInstallation from "../CodexInstallation.ts";
import {
  makeCodexAppServerHelper,
  makeCodexSkillsProbe,
  makePendingCodexProvider,
} from "../CodexProvider.ts";
import { resolveCodexLaunchArgs } from "../codexLaunchArgs.ts";
import { ProviderDriverError } from "../Errors.ts";
import { magpieReasoningLevels, magpieReasoningOptionDescriptor } from "../MagpieThinkingLevels.ts";

const DRIVER = ProviderDriverKind.make("codex");

/** Codex reads this per-instance file, so its model list never includes another supplier's models. */
const serializeCatalog = (models: ReadonlyArray<{ readonly catalog: unknown }>) =>
  JSON.stringify({ models: models.map(({ catalog }) => catalog) });
const BEARER_VARIABLE = "T3CODE_MAGPIE_BEARER";
const BEARER_MARKER = "magpie-local";

function presentModel(model: MagpieModel, index: number) {
  const levels = magpieReasoningLevels(model.reasoningLevels);
  const descriptor = magpieReasoningOptionDescriptor(model.reasoningLevels);
  const defaultLevel = levels.find((level) => level.toLowerCase() === "medium") ?? levels[0];
  const options = descriptor?.type === "select" ? descriptor.options : [];
  const snapshot: ServerProviderModel = {
    slug: model.id,
    name: model.name,
    isCustom: false,
    isDefault: index === 0,
    capabilities: {
      optionDescriptors: descriptor ? [descriptor] : [],
    },
  };
  return {
    snapshot,
    catalog: {
      slug: model.id,
      display_name: model.name,
      base_instructions: "You are a coding assistant. Follow the user's instructions.",
      default_reasoning_level: defaultLevel ?? null,
      supported_reasoning_levels: options.map(({ id, label }) => ({
        effort: id,
        description: label,
      })),
      shell_type: model.tools ? "shell_command" : "disabled",
      visibility: "list",
      supported_in_api: true,
      priority: index,
      supports_reasoning_summaries: false,
      supports_reasoning_summary_parameter: false,
      support_verbosity: false,
      truncation_policy: { mode: "tokens", limit: 10_000 },
      context_window: model.contextWindow,
      max_context_window: model.contextWindow,
      auto_compact_token_limit:
        model.contextWindow && model.maxOutputTokens && model.maxOutputTokens < model.contextWindow
          ? model.contextWindow - model.maxOutputTokens
          : undefined,
      experimental_supported_tools: [],
      input_modalities: model.image ? ["text", "image"] : ["text"],
    },
  };
}

function magpieEnvironment(environment: NodeJS.ProcessEnv, homePath: string): NodeJS.ProcessEnv {
  const sanitized = Object.fromEntries(
    Object.entries(environment).filter(
      ([key]) =>
        !/^(?:openai_|codex_|chatgpt_|t3code_codex_|t3code_magpie_|access_token$|no_proxy$)/iu.test(
          key,
        ),
    ),
  );
  const noProxy = [environment.no_proxy ?? environment.NO_PROXY, "127.0.0.1", "localhost", "::1"]
    .filter(Boolean)
    .join(",");
  return {
    ...sanitized,
    CODEX_HOME: homePath,
    NO_PROXY: noProxy,
    no_proxy: noProxy,
    [BEARER_VARIABLE]: BEARER_MARKER,
  };
}

function magpieLaunchArgs(baseUrl: string, catalogPath: string, defaultModel: string) {
  return [
    'model_provider="t3_magpie"',
    `model_providers.t3_magpie={name="Magpie",base_url=${JSON.stringify(baseUrl)},wire_api="responses",env_key="${BEARER_VARIABLE}",requires_openai_auth=false,supports_websockets=false}`,
    `model_catalog_json=${JSON.stringify(catalogPath)}`,
    `model=${JSON.stringify(defaultModel)}`,
    'cli_auth_credentials_store="ephemeral"',
    "features.api_key_model_discovery=false",
    "features.plugins=false",
    "features.apps=false",
    "features.multi_agent=false",
    "features.multi_agent_v2=false",
    "agents.enabled=false",
    "analytics.enabled=false",
    "feedback.enabled=false",
    'web_search="disabled"',
  ]
    .map((value) => `-c ${JSON.stringify(value)}`)
    .join(" ");
}

const unavailableMessages = {
  offline: "Magpie is offline. Start Magpie and sync its providers.",
  empty: "Magpie did not report any models for this provider.",
  superseded:
    "T3 Code now has a native provider for this supplier. Use that native provider; this instance stays for your history.",
};

export const makeMagpieCodexProvider = Effect.fn("makeMagpieCodexProvider")(function* (
  input: ProviderDriverCreateInput<CodexSettings>,
  magpie: MagpieCodexSettings,
) {
  const { instanceId, displayName, accentColor, enabled } = input;
  const installation = yield* CodexInstallation.CodexInstallation;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const host = yield* ProviderHost.ProviderHost;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const hash = (text: string) =>
    digest.digest(Digest.sha256, new TextEncoder().encode(text)).pipe(Effect.map(Hex.encode));
  const instanceKey = yield* hash(instanceId).pipe(Effect.orDie);
  const directory = path.resolve(stateDir, "providers", "magpie", instanceKey);
  const homePath = path.join(directory, "home");
  const continuationIdentity = { driverKind: DRIVER, continuationKey: `codex:home:${homePath}` };
  const stamp = withInstanceIdentity({
    instanceId,
    driverKind: DRIVER,
    displayName,
    accentColor,
    continuationGroupKey: continuationIdentity.continuationKey,
  });

  const uniqueModels = [...new Map(magpie.models.map((model) => [model.id, model])).values()];
  const models = uniqueModels.map(presentModel);
  const catalog = serializeCatalog(models);
  const revision = yield* hash(catalog).pipe(Effect.orDie);
  const catalogPath = path.join(directory, `models-${revision}.json`);
  const origin = `http://127.0.0.1:${magpie.port}`;
  const environment = magpieEnvironment(
    yield* mergeProviderInstanceEnvironment(input.environment, yield* HostProcess.Environment),
    homePath,
  );
  const settings: CodexSettings = {
    ...input.config,
    enabled,
    homePath,
    shadowHomePath: "",
    launchArgs: magpieLaunchArgs(`${origin}/v1`, catalogPath, models[0]?.snapshot.slug ?? ""),
    customModels: [],
  };
  const problem = !enabled
    ? "Magpie provider is disabled in T3 Code settings."
    : magpie.state !== "ready"
      ? unavailableMessages[magpie.state]
      : models.length === 0
        ? unavailableMessages.empty
        : undefined;
  const setup = { canAuthenticate: false, canInstall: true };
  const prepareCatalog = Effect.gen(function* () {
    yield* fileSystem.makeDirectory(homePath, { recursive: true, mode: 0o700 });
    if (yield* fileSystem.exists(catalogPath)) return;
    // Catalogs are immutable by content so sessions already opening keep their own revision.
    const staging = yield* fileSystem.makeTempDirectoryScoped({ directory, prefix: ".catalog-" });
    const temporary = path.join(staging, "models.json");
    yield* fileSystem.writeFileString(temporary, catalog, { flag: "wx", mode: 0o600 });
    yield* fileSystem.rename(temporary, catalogPath);
  }).pipe(Effect.scoped);
  const pending = makePendingCodexProvider(settings).pipe(
    Effect.map((draft) =>
      stamp({ ...draft, setup, runtimePaths: { homePath, shadowHomePath: null } }),
    ),
  );
  const installMessage = "Install or update Codex before using this Magpie provider.";
  const catalogMessage =
    "Could not prepare the Magpie model catalog. Check the T3 Code data directory.";
  const check = Effect.gen(function* () {
    const base = yield* pending;
    if (!enabled) return base;
    const executable = yield* installation.resolve().pipe(Effect.option);
    if (executable._tag === "None") return { ...base, message: problem ?? installMessage };
    const installed = {
      ...base,
      installed: true,
      installedVersion: executable.value.version,
      version: executable.value.version,
    };
    if (problem) return { ...installed, message: problem };
    return yield* prepareCatalog.pipe(
      Effect.match({
        onFailure: () => ({ ...installed, message: catalogMessage }),
        onSuccess: () => ({
          ...installed,
          availability: "available" as const,
          status: "ready" as const,
          auth: { status: "authenticated" as const, label: "Magpie", endpoint: origin },
          message: undefined,
          models: models.map(({ snapshot }) => snapshot),
        }),
      }),
    );
  });
  const snapshot = yield* makeManagedServerProvider({
    resolveMaintenance: () => Effect.succeed({ provider: DRIVER, packageName: null, update: null }),
    getSettings: host.settings.get,
    streamSettings: host.settings.changes,
    haveSettingsChanged: () => false,
    initialSnapshot: () => pending,
    checkProvider: check,
  }).pipe(
    Effect.mapError(
      (cause) =>
        new ProviderDriverError({ driver: DRIVER, instanceId, detail: catalogMessage, cause }),
    ),
  );
  const resolveRuntime = Effect.gen(function* () {
    if (problem)
      return yield* new ProviderSetupError({ instanceId, operation: "runtime", detail: problem });
    const executable = yield* installation
      .acquire()
      .pipe(
        Effect.mapError(
          () =>
            new ProviderSetupError({ instanceId, operation: "install", detail: installMessage }),
        ),
      );
    yield* prepareCatalog.pipe(
      Effect.mapError(
        (cause) =>
          new ProviderSetupError({
            instanceId,
            operation: "runtime",
            detail: catalogMessage,
            cause,
          }),
      ),
    );
    return {
      config: { ...settings, binaryPath: executable.executablePath },
      environment,
      revision,
    };
  });
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const codexHelper = yield* makeCodexAppServerHelper().pipe(
    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
  );
  const probeSkills = yield* makeCodexSkillsProbe(codexHelper);
  const snapshotForCwd = Effect.fn("CodexMagpieProvider.snapshotForCwd")(function* (cwd: string) {
    return yield* Effect.gen(function* () {
      const runtime = yield* resolveRuntime.pipe(
        Effect.mapError(
          (cause) =>
            new ProviderDriverError({
              driver: DRIVER,
              instanceId,
              detail: `Could not prepare the Magpie Codex runtime for '${cwd}'.`,
              cause,
            }),
        ),
      );
      const [machine, skills] = yield* Effect.all([
        snapshot.getSnapshot,
        probeSkills({
          binaryPath: runtime.config.binaryPath,
          homePath: runtime.config.homePath,
          launchArgs: resolveCodexLaunchArgs(runtime.config.launchArgs, runtime.environment),
          cwd,
          environment: runtime.environment,
        }).pipe(
          Effect.timeout(resolveProviderProbeTimeoutMs("codex", 20_000, runtime.environment)),
        ),
      ]);
      return { ...machine, skills };
    }).pipe(
      Effect.scoped,
      Effect.mapError(
        (cause) =>
          new ProviderDriverError({
            driver: DRIVER,
            instanceId,
            detail: `Failed to probe Magpie Codex skills for '${cwd}'`,
            cause,
          }),
      ),
    );
  });

  const adapter = yield* createCodexAdapterV2(
    { ...input, config: settings },
    {
      resolveRuntime,
      compatibility: installation.compatibility,
      models: snapshot.getSnapshot.pipe(Effect.map((value) => value.models)),
    },
  ).pipe(
    Effect.mapError(
      (cause) =>
        new ProviderDriverError({
          driver: DRIVER,
          instanceId,
          detail: "Failed to build the Magpie Codex adapter.",
          cause,
        }),
    ),
  );
  const orchestrationAdapter: ProviderInstance["orchestrationAdapter"] = {
    ...adapter,
    openSession: (session) =>
      problem || uniqueModels.some(({ id }) => id === session.modelSelection.model)
        ? adapter.openSession(session)
        : Effect.fail(
            new ProviderAdapter.ProviderAdapterOpenSessionError({
              driver: DRIVER,
              providerSessionId: session.providerSessionId,
              cause: "This model is no longer available from this Magpie provider.",
            }),
          ),
  };
  const textGeneration = yield* makeCodexTextGeneration(
    settings,
    environment,
    snapshot.getSnapshot,
    resolveRuntime,
  );
  return {
    instanceId,
    driverKind: DRIVER,
    continuationIdentity,
    displayName,
    accentColor,
    enabled,
    snapshot,
    snapshotForCwd,
    orchestrationAdapter,
    textGeneration,
  } satisfies ProviderInstance;
});
