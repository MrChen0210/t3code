import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { ModelSelection, ProjectId, ProviderInstanceId } from "@t3tools/contracts";
import {
  isProviderAvailable,
  isProviderTextGenerationCapable,
  resolveProjectProviderInstanceEnabled,
  textGeneratorForSelection,
  type ServerProvider,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { exhaustedUsageWindow } from "@t3tools/shared/usageLimits";
import { fallbackTextGenerationModelSelection } from "@t3tools/shared/serverSettings";
import * as ServerSettings from "../serverSettings.ts";
import type {
  ProviderTextGeneration,
  ThreadTitleGenerationInput,
  ThreadTitleGenerationResult,
} from "@t3tools/provider-core/server/textGeneration";
import { TextGenerationError } from "@t3tools/contracts";

import { legacyMagpieAggregateKind } from "../provider/magpieAggregates.ts";
import * as ProviderInstallationGate from "../provider/ProviderInstallationGate.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as SourceControlProviderRegistry from "../sourceControl/SourceControlProviderRegistry.ts";
import * as ThreadTitleLinks from "./ThreadTitleLinks.ts";
import * as TextGenerators from "./TextGenerators.ts";
import * as TextGenerationOperations from "@t3tools/provider-core/server/textGenerationOperations";

export type {
  BranchNameGenerationInput,
  BranchNameGenerationResult,
  CommitMessageGenerationInput,
  CommitMessageGenerationResult,
  PrContentGenerationInput,
  PrContentGenerationResult,
  ReviewGuideGenerationInput,
  ReviewGuideGenerationResult,
  ThreadTitleGenerationInput,
  ThreadTitleGenerationResult,
  TranscriptionPostProcessingInput,
  TranscriptionPostProcessingResult,
} from "@t3tools/provider-core/server/textGeneration";

export class TextGeneration extends Context.Service<TextGeneration, ProviderTextGeneration>()(
  "t3/textGeneration/TextGeneration",
) {}

type TextGenerationOp =
  | "generateCommitMessage"
  | "generatePrContent"
  | "generateBranchName"
  | "generateThreadTitle"
  | "generateReviewGuide"
  | "generateTranscriptionPostProcessing";

const resolveInstance = (
  registry: ProviderInstanceRegistry.ProviderInstanceRegistry["Service"],
  operation: TextGenerationOp,
  instanceId: ProviderInstanceId,
): Effect.Effect<ProviderInstance["textGeneration"], TextGenerationError> =>
  registry.getInstance(instanceId).pipe(
    Effect.flatMap((instance) =>
      instance
        ? Effect.succeed(instance.textGeneration)
        : Effect.fail(
            new TextGenerationError({
              operation,
              detail: `No provider instance registered for id '${instanceId}'.`,
            }),
          ),
    ),
  );

// Review guides investigate the checkout read-only; the other drivers reject that request.
const INVESTIGATING_DRIVERS = new Set(["codex", "claudeAgent"]);

/** @public */
export const make = Effect.gen(function* () {
  const registry = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const sourceControl = yield* SourceControlProviderRegistry.SourceControlProviderRegistry;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const installationGate = yield* ProviderInstallationGate.ProviderInstallationGate;
  const textGenerators = yield* TextGenerators.TextGenerators;
  const generate = Effect.fn("TextGeneration.generate")(function* <A>(
    operation: TextGenerationOp,
    selection: ModelSelection,
    projectId: ProjectId | null | undefined,
    invoke: (
      service: ProviderTextGeneration,
      modelSelection: ModelSelection,
    ) => Effect.Effect<A, TextGenerationError>,
  ) {
    const textGenerator = yield* textGenerators.runner(selection.instanceId);
    // A review guide reaches a text generator only through a fallback; it needs an agent instead.
    const textGeneratorId = selection.instanceId;
    const textGeneratorCannotRun =
      textGenerator !== undefined && operation === "generateReviewGuide";
    if (textGenerator !== undefined && !textGeneratorCannotRun) {
      return yield* invoke(
        TextGenerationOperations.fromRunner("TextGenerator", textGenerator),
        selection,
      );
    }
    const snapshots = yield* registry.listInstances.pipe(
      Effect.flatMap((instances) =>
        Effect.forEach(instances, (instance) => instance.snapshot.getSnapshot),
      ),
    );
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const selected = snapshots.find((provider) => provider.instanceId === selection.instanceId);
    const selectedDisabled = selected?.enabled === false;
    // Only a failed probe counts: a pending one is also not installed yet.
    const unusable =
      textGeneratorCannotRun ||
      selectedDisabled ||
      (selected?.enabled === true &&
        (!isProviderTextGenerationCapable(selected) ||
          selected.models.find((model) => model.slug === selection.model)
            ?.supportsTextGeneration === false ||
          (selected.status === "error" &&
            (!selected.installed || selected.auth.status === "unauthenticated"))));
    if (unusable || exhaustedUsageWindow(selected, now, selection.model)) {
      const settings = yield* serverSettings.getSettings.pipe(
        Effect.mapError(
          (cause) =>
            new TextGenerationError({
              operation,
              detail: "Could not read fallback model settings.",
              cause,
            }),
        ),
      );
      const rejected = selection;
      const fallbackWhere = (sameInstance: boolean) =>
        fallbackTextGenerationModelSelection(
          settings.providerInstances,
          (instanceId, driver, model) => {
            const provider = snapshots.find((candidate) => candidate.instanceId === instanceId);
            return (
              (sameInstance ? model !== rejected.model : instanceId !== rejected.instanceId) &&
              provider?.enabled === true &&
              resolveProjectProviderInstanceEnabled(settings, projectId ?? null, instanceId) &&
              provider.installed &&
              provider.auth.status !== "unauthenticated" &&
              provider.status !== "error" &&
              isProviderAvailable(provider) &&
              isProviderTextGenerationCapable(provider) &&
              provider.models.find((candidate) => candidate.slug === model)
                ?.supportsTextGeneration !== false &&
              (operation !== "generateReviewGuide" || INVESTIGATING_DRIVERS.has(driver)) &&
              !exhaustedUsageWindow(provider, now, model)
            );
          },
          { defaultModelSelection: settings.defaultModelSelection },
        );
      // Another instance first; the rejected instance's other models only when none qualifies.
      selection = fallbackWhere(false) ?? fallbackWhere(true) ?? selection;
    }
    if (textGeneratorCannotRun && selection.instanceId === textGeneratorId) {
      return yield* new TextGenerationError({
        operation,
        detail:
          "Review guides need a coding agent that can read the checkout. None is ready. Pick Codex or Claude as the review guide model in Settings → Source control & issues.",
      });
    }
    if (selectedDisabled && selection.instanceId === selected.instanceId) {
      return yield* new TextGenerationError({
        operation,
        detail:
          "No text generation provider is available. Enable a provider that can generate text in Settings → Providers.",
      });
    }
    return yield* installationGate.execute(
      selection.instanceId,
      resolveInstance(registry, operation, selection.instanceId).pipe(
        Effect.flatMap((service) => invoke(service, selection)),
      ),
    );
  });
  const regenerateThreadTitle = Effect.fn("TextGeneration.regenerateThreadTitle")(function* (
    input: ThreadTitleGenerationInput,
    invoke: (
      service: ProviderTextGeneration,
      selection: ModelSelection,
    ) => Effect.Effect<ThreadTitleGenerationResult, TextGenerationError>,
  ) {
    const unavailable = () =>
      new TextGenerationError({
        operation: "generateThreadTitle",
        detail: "当前会话的模型或提供方不可用。请重新选择可用的模型后重试，或手动改名。",
      });
    const settings = yield* serverSettings.getSettings.pipe(Effect.mapError(unavailable));
    const selection = input.modelSelection;
    const projectId = input.projectId ?? null;
    const id = selection.instanceId;
    const selected = yield* registry.getInstance(id);
    if (!selected && textGeneratorForSelection(settings, id) !== undefined) {
      const runner = yield* textGenerators.runner(id);
      return runner === undefined
        ? yield* unavailable()
        : yield* invoke(TextGenerationOperations.fromRunner("TextGenerator", runner), selection);
    }
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const usable = (provider: ServerProvider, requireListedModel: boolean) => {
      const model = provider.models.find((candidate) => candidate.slug === selection.model);
      return (
        provider.enabled &&
        resolveProjectProviderInstanceEnabled(settings, projectId, provider.instanceId) &&
        isProviderAvailable(provider) &&
        provider.auth.status !== "unauthenticated" &&
        provider.status !== "error" &&
        isProviderTextGenerationCapable(provider) &&
        (!requireListedModel || model !== undefined) &&
        model?.supportsTextGeneration !== false &&
        !exhaustedUsageWindow(provider, now, selection.model)
      );
    };
    const magpieMetadata = (id: ProviderInstanceId) => {
      const config = settings.providerInstances[id]?.config as
        | { readonly magpie?: { readonly legacyAggregate?: boolean } }
        | null
        | undefined;
      return config?.magpie;
    };
    const isMagpie = (id: ProviderInstanceId) =>
      id === "magpie" ||
      id.startsWith("magpie-") ||
      magpieMetadata(id) !== undefined ||
      legacyMagpieAggregateKind(settings.providerInstances[id]) !== undefined;
    const snapshot = yield* selected?.snapshot.getSnapshot ?? Effect.undefined;
    let target = snapshot && usable(snapshot, isMagpie(id)) ? id : undefined;
    const oldAggregate =
      id === "magpie" ||
      magpieMetadata(id)?.legacyAggregate === true ||
      (id === "magpie-codex" &&
        selection.model.includes("/") &&
        !selection.model.startsWith("codex/") &&
        !snapshot?.models.some((model) => model.slug === selection.model));
    const legacyDriverId =
      !selected && settings.providerInstances[id] === undefined && !isMagpie(id);
    if (target === undefined && (oldAggregate || legacyDriverId)) {
      const instances = yield* registry.listInstances;
      const candidates = yield* Effect.forEach(
        instances,
        (instance) => instance.snapshot.getSnapshot,
      );
      // A legacy Magpie route must identify one imported supplier by its exact catalog ID.
      const matches = candidates.filter(
        (candidate) =>
          candidate.installed &&
          (oldAggregate
            ? candidate.driver === "codex" && magpieMetadata(candidate.instanceId) !== undefined
            : String(candidate.driver) === id && !isMagpie(candidate.instanceId)) &&
          usable(candidate, oldAggregate || selection.model.includes("/")),
      );
      if (matches.length === 1) target = matches[0]?.instanceId;
    }
    if (target === undefined) return yield* unavailable();

    return yield* installationGate.execute(
      target,
      Effect.gen(function* () {
        const instance = yield* registry.getInstance(target);
        const currentSettings = yield* serverSettings.getSettings.pipe(
          Effect.mapError(unavailable),
        );
        if (
          !instance ||
          !resolveProjectProviderInstanceEnabled(currentSettings, projectId, target) ||
          !usable(yield* instance.snapshot.getSnapshot, isMagpie(target))
        ) {
          return yield* unavailable();
        }
        return yield* invoke(instance.textGeneration, { ...selection, instanceId: target });
      }),
    );
  });

  return TextGeneration.of({
    generateCommitMessage: Effect.fn("TextGeneration.generateCommitMessage")(function (input) {
      return generate(
        "generateCommitMessage",
        input.modelSelection,
        input.projectId,
        (service, modelSelection) => service.generateCommitMessage({ ...input, modelSelection }),
      );
    }),
    generatePrContent: Effect.fn("TextGeneration.generatePrContent")(function (input) {
      return generate(
        "generatePrContent",
        input.modelSelection,
        input.projectId,
        (service, modelSelection) => service.generatePrContent({ ...input, modelSelection }),
      );
    }),
    generateBranchName: Effect.fn("TextGeneration.generateBranchName")(function (input) {
      return generate(
        "generateBranchName",
        input.modelSelection,
        input.projectId,
        (service, modelSelection) => service.generateBranchName({ ...input, modelSelection }),
      );
    }),
    generateReviewGuide: Effect.fn("TextGeneration.generateReviewGuide")(function (input) {
      return generate(
        "generateReviewGuide",
        input.modelSelection,
        input.projectId,
        (service, modelSelection) => service.generateReviewGuide({ ...input, modelSelection }),
      );
    }),
    generateTranscriptionPostProcessing: Effect.fn(
      "TextGeneration.generateTranscriptionPostProcessing",
    )(function (input) {
      return generate(
        "generateTranscriptionPostProcessing",
        input.modelSelection,
        null,
        (service, modelSelection) =>
          service.generateTranscriptionPostProcessing({ ...input, modelSelection }),
      );
    }),
    generateThreadTitle: Effect.fn("TextGeneration.generateThreadTitle")(function (input) {
      const invoke = Effect.fn("TextGeneration.invokeThreadTitle")(function* (
        textGeneration: ProviderTextGeneration,
        modelSelection: ModelSelection,
      ) {
        const linkedContext =
          input.linkedContext ??
          (yield* ThreadTitleLinks.resolveThreadTitleLinks(input).pipe(
            Effect.provideService(
              SourceControlProviderRegistry.SourceControlProviderRegistry,
              sourceControl,
            ),
          ));
        return yield* textGeneration.generateThreadTitle({
          ...input,
          linkedContext,
          modelSelection,
        });
      });
      return input.previousTitle === undefined
        ? generate("generateThreadTitle", input.modelSelection, input.projectId, invoke)
        : regenerateThreadTitle(input, invoke);
    }),
  });
});

export const layer = Layer.effect(TextGeneration, make).pipe(
  Layer.provideMerge(TextGenerators.layer),
);
