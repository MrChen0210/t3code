/**
 * Compatibility shim: the expert model and composition now live in `@t3tools/contracts`
 * (single implementation). This module re-exports them so existing imports keep working.
 */
export type {
  Expert as ExpertPreset,
  ExpertTeam,
  ExpertSelection,
  ExpertSource,
  ComposeExpertContextInput,
  ComposedExpertContext,
  ExpertRecommendations,
} from "@t3tools/contracts";
export {
  BUILT_IN_EXPERTS,
  composeExpertContext,
  expertRecommendationsFor,
} from "@t3tools/contracts";
