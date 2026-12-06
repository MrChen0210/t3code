import { expect, it } from "vite-plus/test";
import { magpieReasoningOptionDescriptor } from "./MagpieThinkingLevels.ts";

it("keeps every Magpie reasoning level exactly as supplied (no add/remove/rename)", () => {
  const descriptor = magpieReasoningOptionDescriptor([
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
    "ultra",
  ]);
  expect(descriptor).toMatchObject({ id: "reasoningEffort", type: "select", role: "reasoning" });
  if (!descriptor || descriptor.type !== "select") throw new Error("expected a select descriptor");
  expect(descriptor.options.map((option) => option.id)).toEqual([
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
    "ultra",
  ]);
  expect(descriptor.options.map((option) => option.label)).toEqual([
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
    "ultra",
  ]);
  // Native-style renaming must never be applied to Magpie levels.
  expect(descriptor.options.some((option) => option.label === "Extra High")).toBe(false);
});

it("does not invent a level the model does not offer", () => {
  const descriptor = magpieReasoningOptionDescriptor(["low", "high"]);
  if (!descriptor || descriptor.type !== "select") throw new Error("expected a select descriptor");
  expect(descriptor.options.map((option) => option.id)).toEqual(["low", "high"]);
  for (const imaginary of ["medium", "xhigh", "max", "ultra"]) {
    expect(descriptor.options.some((option) => option.id === imaginary)).toBe(false);
  }
});

it("preserves Magpie's original casing and dedupes only identical levels", () => {
  const descriptor = magpieReasoningOptionDescriptor(["Low", "Max", "max"]);
  if (!descriptor || descriptor.type !== "select") throw new Error("expected a select descriptor");
  expect(descriptor.options.map((option) => option.id)).toEqual(["Low", "Max"]);
  expect(descriptor.options.map((option) => option.label)).toEqual(["Low", "Max"]);
});

it("omits the reasoning control when Magpie reports no levels", () => {
  expect(magpieReasoningOptionDescriptor([])).toBeUndefined();
});
