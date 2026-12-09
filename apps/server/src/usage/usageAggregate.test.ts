import type { ServerProvider } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import type { MagpieGatewaySnapshot } from "../provider/MagpieUsageGateway.ts";
import { buildUsageAggregateReport } from "./usageAggregate.ts";

const READ_AT = "2026-12-09T09:00:00.000Z";

function nativeProvider(input: {
  readonly instanceId: string;
  readonly displayName: string;
  readonly driver: string;
  readonly limits?: ServerProvider["usageLimits"];
}): ServerProvider {
  return {
    instanceId: input.instanceId,
    displayName: input.displayName,
    driver: input.driver,
    enabled: true,
    usageLimits: input.limits,
  } as unknown as ServerProvider;
}

function magpie(input?: Partial<MagpieGatewaySnapshot>): MagpieGatewaySnapshot {
  return {
    port: 3425,
    checkedAt: READ_AT,
    quotas: [],
    usage: null,
    ...input,
  };
}

it("merges Magpie quotas with native limits and keeps used, remaining, and reset apart", () => {
  const report = buildUsageAggregateReport({
    readAt: READ_AT,
    providers: [
      nativeProvider({
        instanceId: "codex-managed",
        displayName: "ChatGPT/Codex",
        driver: "codex",
        limits: {
          checkedAt: READ_AT,
          windows: [{ id: "weekly", kind: "weekly", label: "Weekly", usedPercent: 70 }],
        },
      }),
      nativeProvider({
        instanceId: "antigravity-managed",
        displayName: "Antigravity",
        driver: "antigravity",
        limits: {
          checkedAt: READ_AT,
          windows: [],
          unavailable: { reason: "probeFailed", message: "probe failed" },
        },
      }),
    ],
    magpie: magpie({
      quotas: [
        {
          provider: "codearts",
          name: "CodeArts",
          plan: "体验版",
          account: "iam::example",
          alias: "183****0105",
          checkedAt: READ_AT,
          deferred: false,
          readFailed: false,
          windows: [
            {
              name: "总积分",
              usedPercent: 7.43,
              remainingPercent: 92.57,
              usedAmount: 1017.84,
              remainingAmount: 12682.16,
              limitAmount: 13700,
              unit: "credits",
              resetsAt: "2026-12-25T16:00:00.000Z",
            },
          ],
        },
      ],
      usage: {
        period: "30d",
        providers: [
          { provider: "codearts", calls: 12, totalTokens: 900, costUsd: 0.25, costKnown: true },
        ],
        models: [
          {
            provider: "codearts",
            model: "deepseek-v4",
            calls: 12,
            inputTokens: 600,
            outputTokens: 100,
            cacheReadTokens: 200,
            cacheWriteTokens: 0,
            totalTokens: 900,
            costUsd: 0.25,
            costKnown: true,
          },
        ],
      },
    }),
  });

  const codex = report.providers.find((provider) => provider.key === "codex");
  expect(codex?.quotaStatus).toBe("ok");
  expect(codex?.accounts).toHaveLength(1);
  expect(codex?.accounts[0]?.windows[0]).toMatchObject({
    usedPercent: 70,
    remainingPercent: 30,
    source: "native",
  });

  const antigravity = report.providers.find((provider) => provider.key === "antigravity");
  expect(antigravity?.quotaStatus).toBe("unavailable");
  expect(antigravity?.quotaReason).toBe("providerProbeFailed");

  const codearts = report.providers.find((provider) => provider.key === "codearts");
  expect(codearts?.quotaStatus).toBe("ok");
  expect(codearts?.accounts[0]?.label).toBe("183****0105");
  expect(codearts?.accounts[0]?.windows[0]).toMatchObject({
    usedPercent: 7.43,
    remainingPercent: 92.57,
    usedAmount: 1017.84,
    remainingAmount: 12682.16,
    limitAmount: 13700,
    unit: "credits",
  });
  expect(codearts?.models[0]?.totalTokens).toBe(900);
  expect(codearts?.usage).toMatchObject({ calls: 12, totalTokens: 900, costUsd: 0.25 });
});

it("folds Magpie supplier aliases into one provider group and reports gateway failure", () => {
  const report = buildUsageAggregateReport({
    readAt: READ_AT,
    providers: [],
    magpie: magpie({
      quotaFailure: "gatewayUnreachable",
      usageFailure: "gatewayUnreachable",
      quotas: [
        {
          provider: "doubaowork-direct",
          name: "豆包工作 · 独立版",
          account: "安之若素",
          deferred: false,
          readFailed: false,
          windows: [{ name: "每月", usedPercent: 9, remainingPercent: 91 }],
        },
        {
          provider: "agy-cli",
          name: "Antigravity (local agy CLI)",
          account: "user@example.com",
          deferred: true,
          readFailed: false,
          windows: [{ name: "Gemini · 7 days", usedPercent: 47, remainingPercent: 53 }],
        },
      ],
    }),
  });

  expect(report.providers.map((provider) => provider.key)).toEqual(["antigravity", "doubao"]);
  expect(report.providers.find((provider) => provider.key === "antigravity")?.quotaStatus).toBe(
    "partial",
  );
  expect(report.providers.find((provider) => provider.key === "antigravity")?.quotaReason).toBe(
    "readDeferred",
  );
  expect(report.sources.find((source) => source.id === "magpie")).toMatchObject({
    status: "unavailable",
    reason: "gatewayUnreachable",
  });
});

it("names a provider without any quota source instead of inventing numbers", () => {
  const report = buildUsageAggregateReport({
    readAt: READ_AT,
    providers: [
      nativeProvider({ instanceId: "cursor-1", displayName: "Cursor", driver: "cursor" }),
    ],
    magpie: magpie(),
  });
  const cursor = report.providers.find((provider) => provider.key === "cursor");
  expect(cursor?.quotaStatus).toBe("unavailable");
  expect(cursor?.quotaReason).toBe("noQuotaSource");
  expect(cursor?.accounts[0]?.windows).toEqual([]);
  expect(report.sources.find((source) => source.id === "native")).toMatchObject({
    status: "unavailable",
    reason: "noQuotaSource",
  });
});
