// @effect-diagnostics nodeBuiltinImport:off - the client end-to-end check starts a local signed controller.
// @effect-diagnostics globalFetch:off - probes the real listener, not an Effect HTTP client.
// @effect-diagnostics globalDate:off - the external client signs with the real wall clock.
// Run with MUSE_SCREENSHOT_E2E=1; it drives the real muse-controller-client.mjs from Desktop/Muse.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";
import * as NodeChildProcess from "node:child_process";

import { describe, expect, it } from "vite-plus/test";
import packageJson from "../../package.json" with { type: "json" };

import {
  createMuseHttpServer,
  captureMuseScreenshot,
  makeMuseScreenshotStore,
  museScreenshotFolderName,
} from "./MuseController.ts";
import type { MuseGateway } from "./MuseHttp.ts";

const execFileAsync = NodeUtil.promisify(NodeChildProcess.execFile);
const enabled = process.env.MUSE_SCREENSHOT_E2E === "1";
const CLIENT =
  process.env.MUSE_CONTROLLER_CLIENT?.trim() ||
  NodePath.join(NodeOS.homedir(), "Desktop", "Muse", "muse-controller-client.mjs");

describe.skipIf(!enabled)("Muse screenshot client over signed HTTP", () => {
  it("captures, lists and reads a screenshot through the real client", async () => {
    const root = NodePath.join(NodeOS.tmpdir(), "muse-client-e2e-" + NodeCrypto.randomUUID());
    const version = packageJson.version;
    const build = /\.(\d+)$/u.exec(version)?.[1] ?? "";
    const store = makeMuseScreenshotStore({ root, version });
    const pair = NodeCrypto.generateKeyPairSync("ed25519");
    const publicKeyX = (pair.publicKey.export({ format: "jwk" }) as { x: string }).x;
    const privateKeyPem = pair.privateKey.export({ format: "pem", type: "pkcs8" }).toString();
    const gateway: MuseGateway = {
      capabilities: async () => ({ projects: [], providers: [], commands: [] }),
      createThread: async () => ({ threadId: "thread-1" }),
      readThread: async () => ({}) as never,
      sendMessage: async () => undefined,
      switchModel: async () => ({}) as never,
      interrupt: async () => undefined,
      takeScreenshot: async (input) => captureMuseScreenshot({ store, ...input }),
      listScreenshots: async () => store.list(),
      readScreenshot: async (input) => store.read(input.version, input.fileName),
    };
    let port = 0;
    const server = createMuseHttpServer({
      gateway,
      getConfig: () => ({ enabled: true, port, publicKeyX }),
      getHealth: () => ({ enabled: true, listening: true, port }),
      // oxlint-disable-next-line t3code/no-wall-clock-in-tests -- the external client signs with the real wall clock.
      now: () => Date.now(),
      seenNonces: new Map(),
      idempotency: new Map(),
      audit: async () => undefined,
      beginCall: () => true,
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const address = server.address();
    if (address === null || typeof address === "string") throw new Error("no port");
    port = address.port;
    const env = {
      ...process.env,
      MUSE_CONTROLLER_URL: "http://127.0.0.1:" + port,
      MUSE_CONTROLLER_PRIVATE_KEY: privateKeyPem,
    };
    const runClient = (args: string[]) =>
      execFileAsync(process.execPath, [CLIENT, ...args], { env, timeout: 60_000 });
    try {
      const out = NodePath.join(root, "client.png");
      const captured = await runClient(["screenshot", "--label", "client-verify", "--out", out]);
      const capturedJson = JSON.parse(captured.stdout.trim()) as {
        fileName: string;
        version: string;
      };
      expect(capturedJson.fileName.endsWith("-client-verify.png")).toBe(true);
      const png = NodeFS.readFileSync(out);
      expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");

      const listed = await runClient(["screenshot-list"]);
      expect(listed.stdout).toContain(museScreenshotFolderName(version));
      expect(listed.stdout).toContain(capturedJson.fileName);

      const readOut = NodePath.join(root, "read-back.png");
      await runClient([
        "screenshot-read",
        build,
        "--file",
        capturedJson.fileName,
        "--out",
        readOut,
      ]);
      expect(
        NodeCrypto.createHash("sha256").update(NodeFS.readFileSync(readOut)).digest("hex"),
      ).toBe(NodeCrypto.createHash("sha256").update(png).digest("hex"));

      const unsigned = await fetch("http://127.0.0.1:" + port + "/muse/v1/screenshots");
      expect(unsigned.status).toBe(401);
    } finally {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  });
});
