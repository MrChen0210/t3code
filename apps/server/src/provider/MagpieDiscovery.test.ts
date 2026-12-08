// @effect-diagnostics nodeBuiltinImport:off - isolated gateway and its generated manifest.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts";
import {
  MAGPIE_AUTHORIZED_MODELS_FILE,
  readMagpieAuthorizedModels,
  restrictMagpieInstances,
} from "./MagpieAuthorization.ts";
import { reconcileMagpieSettings } from "./MagpieImport.ts";
import * as NodeHttp from "node:http";
import { expect, it } from "vite-plus/test";
import {
  discoverMagpie,
  nativeMagpieSupplierName,
  stableMagpieInstanceId,
} from "./MagpieDiscovery.ts";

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

it("groups aliases and preserves the advertised routing IDs and model capabilities", async () => {
  await withGateway(
    (request, response) => {
      if (request.url === "/api/hello") {
        response.end(JSON.stringify({ name: "magpie", version: "test" }));
        return;
      }
      expect(request.url).toBe("/v1/models");
      response.end(
        JSON.stringify({
          data: [
            {
              id: "agy-cli/claude-opus",
              owned_by: "Antigravity CLI",
              display_name: "Claude Opus",
              context_window: 1_000_000,
              max_output_tokens: 64_000,
              modalities: { input: ["text", "image"] },
              reasoning_levels: ["low", "high"],
              supported_reasoning_levels: [{ effort: "High" }, { effort: "max" }],
              tool_call: true,
            },
            { id: "agy-cli/gemini", context_length: 8_000 },
            { id: "agy-cli/gemini", owned_by: "agy-cli" },
            { id: "doubao/kimi", owned_by: "doubao", display_name: "豆包工作 Kimi K3" },
            { id: "private/model", owned_by: "私有供应商" },
            { id: "routed-model" },
          ],
        }),
      );
    },
    async (port) => {
      expect(await discoverMagpie({ port })).toEqual({
        port,
        groups: [
          {
            key: "antigravity",
            name: "Antigravity",
            models: [
              {
                id: "agy-cli/claude-opus",
                name: "Claude Opus",
                contextWindow: 1_000_000,
                maxOutputTokens: 64_000,
                reasoningLevels: ["low", "high", "max"],
                image: true,
                tools: true,
              },
              {
                id: "agy-cli/gemini",
                name: "agy-cli/gemini",
                contextWindow: 8_000,
                reasoningLevels: [],
                image: false,
                tools: false,
              },
            ],
          },
          {
            key: "doubao",
            name: "豆包工作",
            models: [
              {
                id: "doubao/kimi",
                name: "Kimi K3",
                reasoningLevels: [],
                image: false,
                tools: false,
              },
            ],
          },
          {
            key: "私有供应商",
            name: "私有供应商",
            models: [
              {
                id: "private/model",
                name: "private/model",
                reasoningLevels: [],
                image: false,
                tools: false,
              },
            ],
          },
          {
            key: "routing",
            name: "Magpie 路由组",
            models: [
              {
                id: "routed-model",
                name: "routed-model",
                reasoningLevels: [],
                image: false,
                tools: false,
              },
            ],
          },
        ],
        skipped: [],
      });
    },
  );
});

it("produces stable, bounded instance IDs for aliases and supplier names that need normalization", () => {
  expect(nativeMagpieSupplierName(" AGY_cli ")).toBe("Antigravity");
  expect(nativeMagpieSupplierName("Claude Agent")).toBe("Claude");
  expect(nativeMagpieSupplierName("ChatGPT")).toBe("ChatGPT/Codex");
  expect(nativeMagpieSupplierName("openai_codex")).toBe("ChatGPT/Codex");
  expect(nativeMagpieSupplierName("CodeArts")).toBeUndefined();
  expect(nativeMagpieSupplierName("Doubao")).toBeUndefined();
  expect(stableMagpieInstanceId("Antigravity CLI")).toBe("magpie-antigravity");
  expect(stableMagpieInstanceId("Doubao")).toBe("magpie-doubao");
  expect(stableMagpieInstanceId("CodeArts")).toBe("magpie-codearts");
  expect(stableMagpieInstanceId("Custom Service")).toBe(stableMagpieInstanceId("custom service"));
  expect(stableMagpieInstanceId("custom service")).not.toBe(
    stableMagpieInstanceId("custom-service"),
  );
  expect(stableMagpieInstanceId("供应商")).toMatch(/^magpie-supplier-[a-f0-9]{12}$/u);
  expect(stableMagpieInstanceId("x".repeat(80))).toMatch(/^[a-z][a-z0-9_-]{1,63}$/u);
});

it("does not request a catalog unless the gateway identifies as Magpie", async () => {
  const paths: Array<string | undefined> = [];
  await withGateway(
    (request, response) => {
      paths.push(request.url);
      response.writeHead(302, { Location: "/elsewhere" });
      response.end("private response body");
    },
    async (port) => {
      await expect(discoverMagpie({ port })).rejects.toThrow(
        /^Magpie is unavailable on this computer\.$/u,
      );
      expect(paths).toEqual(["/api/hello"]);
    },
  );
});

it("rejects a catalog above the response limit with a sanitized error", async () => {
  await withGateway(
    (request, response) => {
      if (request.url === "/api/hello") {
        response.end('{"name":"magpie"}');
        return;
      }
      response.end(JSON.stringify({ data: [], padding: "x".repeat(2 * 1024 * 1024) }));
    },
    async (port) => {
      await expect(discoverMagpie({ port })).rejects.toThrow(
        /^Magpie is unavailable on this computer\.$/u,
      );
    },
  );
});

it("syncs the T3 Code grant lifecycle against Magpie's wider gateway catalog", async () => {
  const folder = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-magpie-grants-"));
  const manifest = NodePath.join(folder, MAGPIE_AUTHORIZED_MODELS_FILE);
  const series = (owner: string, size: number) =>
    Array.from({ length: size }, (_, index) => ({
      id: owner + "/model-" + index,
      owned_by: owner,
    }));
  const authorized = [...series("codearts", 7), ...series("doubaowork-direct", 18)];
  const codex = series("codex", 2);
  const antigravity = series("agy-cli", 4);
  const grant = (entries: ReadonlyArray<{ id: string }>) =>
    NodeFSP.writeFile(
      manifest,
      JSON.stringify({ models: entries.map(({ id }) => ({ slug: id })) }),
    );

  try {
    await grant(authorized);
    await withGateway(
      (request, response) => {
        response.end(
          JSON.stringify(
            request.url === "/api/hello"
              ? { name: "magpie" }
              : { data: [...authorized, ...codex, ...antigravity] },
          ),
        );
      },
      async (port) => {
        const catalog = await discoverMagpie({ port });
        expect(catalog.groups.map(({ models }) => models.length)).toEqual([7, 18, 2, 4]);
        const first = await readMagpieAuthorizedModels(manifest);
        const seed = reconcileMagpieSettings(DEFAULT_SERVER_SETTINGS, catalog, first, {
          keys: ["codearts", "doubaowork-direct", "codex", "antigravity"],
          autoSync: true,
        });
        const keys = (settings: typeof seed) => Object.keys(settings.providerInstances).sort();
        const expected = ["magpie-codearts", "magpie-doubaowork-direct"];
        expect(keys(seed)).toEqual(expected);
        expect(
          keys(reconcileMagpieSettings(restrictMagpieInstances(seed, first), catalog, first)),
        ).toEqual(expected);

        await grant([...authorized, ...codex]);
        const enabled = reconcileMagpieSettings(
          seed,
          catalog,
          await readMagpieAuthorizedModels(manifest),
          {
            keys: ["codex"],
            autoSync: true,
          },
        );
        expect(keys(enabled)).toEqual([
          "magpie-codearts",
          "magpie-codex",
          "magpie-doubaowork-direct",
        ]);

        await grant(authorized);
        const revoked = await readMagpieAuthorizedModels(manifest);
        const afterSync = reconcileMagpieSettings(enabled, catalog, revoked);
        expect(keys(afterSync)).toEqual(expected);
        expect(afterSync.providerInstances).toEqual(seed.providerInstances);
        const restarted = restrictMagpieInstances(JSON.parse(JSON.stringify(afterSync)), revoked);
        expect(keys(reconcileMagpieSettings(restarted, catalog, revoked))).toEqual(expected);
      },
    );
    await NodeFSP.writeFile(manifest, "{broken");
    expect(await readMagpieAuthorizedModels(manifest)).toEqual(new Set());
  } finally {
    await NodeFSP.unlink(manifest);
    await NodeFSP.rmdir(folder);
  }
});
