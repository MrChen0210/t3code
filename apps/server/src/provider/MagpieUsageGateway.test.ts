// @effect-diagnostics-next-line nodeBuiltinImport:off - the test gateway is a real loopback HTTP server.
import * as NodeHttp from "node:http";
import { expect, it } from "vite-plus/test";

import {
  decodeMagpieQuotas,
  decodeMagpieUsage,
  readMagpieUsageSnapshot,
} from "./MagpieUsageGateway.ts";

async function withGateway(
  listener: NodeHttp.RequestListener,
  run: (port: number) => Promise<void>,
): Promise<void> {
  const server = NodeHttp.createServer(listener);
  server.listen(0, "127.0.0.1");
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("Missing TCP port");
  try {
    await run(address.port);
  } finally {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

it("reads quotas and usage through the gateway's public endpoints", async () => {
  const requested: string[] = [];
  await withGateway(
    (request, response) => {
      requested.push(request.url ?? "");
      if (request.url === "/api/hello") {
        response.end(JSON.stringify({ name: "magpie", version: "test" }));
        return;
      }
      if (request.url === "/v1/magpie/quotas") {
        response.end(
          JSON.stringify({
            data: [
              {
                provider: "codearts",
                name: "CodeArts",
                plan: "体验版",
                user: "iam::example",
                alias: "183****0105",
                readAt: "2026-12-09T16:31:10.7005441+08:00",
                windows: [
                  {
                    name: "基础积分包",
                    used: 100,
                    remaining: 0,
                    limit: 500,
                    unit: "credits",
                    aside: true,
                  },
                ],
              },
              {
                provider: "codex",
                name: "ChatGPT",
                user: "user@example.com",
                readError: "TLS handshake timeout",
                windows: [{ name: "7 days", used: 70, remaining: 30 }],
              },
            ],
          }),
        );
        return;
      }
      if (request.url === "/v1/magpie/usage") {
        response.end(
          JSON.stringify({
            period: "30d",
            models: [
              {
                provider: "codearts",
                model: "deepseek-v4",
                calls: 2,
                input: 100,
                output: 20,
                cache_read: 30,
                cache_write: 5,
                cost: 0.01,
                unpriced: 0,
              },
            ],
            providers: [
              {
                provider: "codearts",
                calls: 2,
                input: 100,
                output: 20,
                cache_read: 30,
                cache_write: 5,
                cost: 0.01,
                unpriced: 0,
              },
            ],
          }),
        );
        return;
      }
      response.writeHead(404).end();
    },
    async (port) => {
      const snapshot = await readMagpieUsageSnapshot({ port });
      expect(snapshot.quotaFailure).toBeUndefined();
      expect(snapshot.usageFailure).toBeUndefined();
      expect(requested[0]).toBe("/api/hello");
      expect(requested).toContain("/v1/magpie/quotas");
      expect(requested).toContain("/v1/magpie/usage");

      expect(snapshot.quotas[0]?.alias).toBe("183****0105");
      expect(snapshot.quotas[0]?.checkedAt).toBe("2026-12-09T08:31:10.700Z");
      expect(snapshot.quotas[0]?.windows[0]).toMatchObject({
        usedPercent: 100,
        remainingPercent: 0,
        usedAmount: 500,
        remainingAmount: 0,
        limitAmount: 500,
        unit: "credits",
        secondary: true,
      });
      expect(snapshot.quotas[1]?.readFailed).toBe(true);
      expect(snapshot.quotas[1]?.detail).toBe("TLS handshake timeout");
      expect(snapshot.usage?.models[0]).toMatchObject({
        provider: "codearts",
        model: "deepseek-v4",
        totalTokens: 155,
        costKnown: true,
      });
    },
  );
});

it("reports an unreachable gateway without inventing a snapshot", async () => {
  await withGateway(
    (_request, response) => {
      response.writeHead(404).end();
    },
    async (port) => {
      const snapshot = await readMagpieUsageSnapshot({ port });
      expect(snapshot.quotaFailure).toBe("gatewayUnreachable");
      expect(snapshot.usageFailure).toBe("gatewayUnreachable");
      expect(snapshot.quotas).toEqual([]);
      expect(snapshot.usage).toBeNull();
    },
  );
});

it("rejects malformed quota and usage bodies as bad responses", () => {
  expect(decodeMagpieQuotas({ data: [{ name: "missing provider" }] })).toEqual([]);
  expect(decodeMagpieQuotas({ data: "not an array" })).toBeUndefined();
  expect(decodeMagpieUsage({ models: [{ model: "missing provider" }] })).toEqual({
    models: [],
    providers: [],
  });
  expect(decodeMagpieUsage({ providers: "not an array" })).toBeUndefined();

  const tolerant = decodeMagpieQuotas({
    data: [
      {
        provider: "tolerant",
        windows: [{ name: 42 }, { name: "7 days", used: 5 }],
      },
    ],
  });
  expect(tolerant?.[0]?.windows).toHaveLength(1);
  expect(tolerant?.[0]?.windows[0]?.remainingPercent).toBe(95);

  const usage = decodeMagpieUsage({
    models: [
      { provider: "tolerant", model: 42 },
      { provider: "tolerant", model: "ok", calls: 1 },
    ],
    providers: [
      { provider: "tolerant", calls: "bad" },
      { provider: "tolerant", calls: 1 },
    ],
  });
  expect(usage?.models).toHaveLength(1);
  expect(usage?.providers).toHaveLength(1);
});

it("derives the missing percentage side and keeps gateway burn-rate details", () => {
  const accounts = decodeMagpieQuotas({
    data: [
      {
        provider: "codearts",
        name: "CodeArts",
        kind: "subscription",
        until: "2026-12-30T13:06:57Z",
        lastServedAt: "2026-12-10T01:38:36.7099009Z",
        windows: [
          {
            name: "5 hours",
            used: 12,
            limit: 1000,
            unit: "credits",
            pool: "Gemini",
            runsOutAt: "2026-12-10T16:00:10.152Z",
            holds: { tokens: 1234, cost: 0.5, calls: 4, priced: true },
          },
        ],
      },
      {
        provider: "null-safe",
        name: "Null safe",
        windows: [{ name: "7 days", used: null, remaining: null, holds: null }],
      },
    ],
  });

  expect(accounts?.[0]?.kind).toBe("subscription");
  expect(accounts?.[0]?.subscriptionUntil).toBe("2026-12-30T13:06:57.000Z");
  expect(accounts?.[0]?.lastServedAt).toBe("2026-12-10T01:38:36.709Z");
  expect(accounts?.[0]?.windows[0]).toMatchObject({
    name: "5 hours",
    usedPercent: 12,
    remainingPercent: 88,
    usedAmount: 120,
    remainingAmount: 880,
    limitAmount: 1000,
    pool: "Gemini",
    runsOutAt: "2026-12-10T16:00:10.152Z",
    periodTokens: 1234,
    periodCostUsd: 0.5,
    periodCalls: 4,
    periodPriced: true,
  });
  expect(accounts?.[1]?.windows[0]).toMatchObject({ name: "7 days" });
  expect(accounts?.[1]?.windows[0]?.usedPercent).toBeUndefined();
  expect(accounts?.[1]?.windows[0]?.remainingPercent).toBeUndefined();
});
