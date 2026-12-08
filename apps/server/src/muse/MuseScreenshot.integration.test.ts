// @effect-diagnostics nodeBuiltinImport:off - the integration check starts a local page and inspects PNG files.
// Run with MUSE_SCREENSHOT_E2E=1 to exercise the real companion window and a real page capture.
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import packageJson from "../../package.json" with { type: "json" };
import {
  captureMuseScreenshot,
  makeMuseControllerCore,
  makeMuseScreenshotStore,
  museScreenshotFolderName,
} from "./MuseController.ts";

const enabled = process.env.MUSE_SCREENSHOT_E2E === "1";
const PNG_SIGNATURE = "89504e470d0a1a0a";

const tempRoot = () => NodePath.join(NodeOS.tmpdir(), `muse-shot-e2e-${NodeCrypto.randomUUID()}`);

describe.skipIf(!enabled)("Muse real screenshot capture", () => {
  it("captures the companion window into the dated version folder, then lists and reads it back", async () => {
    const root = tempRoot();
    const version = packageJson.version;
    const store = makeMuseScreenshotStore({ root, version });
    try {
      const shot = await captureMuseScreenshot({
        store,
        url: undefined,
        threadId: undefined,
        label: "window-verify",
      });
      expect(shot.fileName.endsWith("-window-verify.png")).toBe(true);
      expect(shot.path).toContain(museScreenshotFolderName(version));
      expect(shot.sizeBytes).toBeGreaterThan(1_000);
      expect(Buffer.from(shot.imageBase64, "base64").subarray(0, 8).toString("hex")).toBe(
        PNG_SIGNATURE,
      );

      const listing = await store.list();
      expect(listing.folders.map((folder) => folder.name)).toEqual([
        museScreenshotFolderName(version),
      ]);
      expect(listing.folders[0]?.screenshots.map((file) => file.fileName)).toContain(shot.fileName);

      const read = await store.read(shot.version, shot.fileName);
      expect(read.imageBase64).toBe(shot.imageBase64);
      expect(read.sizeBytes).toBe(shot.sizeBytes);
    } finally {
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  });

  it("captures a page by URL into the same version folder", async () => {
    const root = tempRoot();
    const server = NodeHttp.createServer((request, response) => {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end(
        "<!doctype html><html><body style='background:#123456;color:#fff;font:32px system-ui'>Muse screenshot page</body></html>",
      );
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const address = server.address();
    if (address === null || typeof address === "string") throw new Error("no port");
    const store = makeMuseScreenshotStore({ root, version: packageJson.version });
    try {
      const shot = await captureMuseScreenshot({
        store,
        url: `http://127.0.0.1:${address.port}/`,
        threadId: undefined,
        label: "url-verify",
      });
      expect(shot.source).toBe("url");
      expect(shot.sizeBytes).toBeGreaterThan(1_000);
      expect(Buffer.from(shot.imageBase64, "base64").subarray(0, 8).toString("hex")).toBe(
        PNG_SIGNATURE,
      );
      const read = await store.read(shot.version, shot.fileName);
      expect(read.imageBase64).toBe(shot.imageBase64);
    } finally {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      NodeFS.rmSync(root, { recursive: true, force: true });
    }
  });

  it("keeps only the latest version after the dedicated retention executor deletes the previous one", async () => {
    const root = tempRoot();
    const previousVersion = "0.1.14-custom.20261207.73";
    const currentVersion = packageJson.version;
    const previousFolder = museScreenshotFolderName(previousVersion);
    const previous = makeMuseScreenshotStore({ root, version: previousVersion });

    const png = Buffer.from(PNG_SIGNATURE.repeat(2), "hex");
    await previous.save("20261207T090000Z-old.png", new Uint8Array(png));
    const current = makeMuseScreenshotStore({ root, version: currentVersion });
    const shot = await captureMuseScreenshot({
      store: current,
      url: undefined,
      threadId: undefined,
      label: "latest-verify",
    });
    expect(shot.sizeBytes).toBeGreaterThan(1_000);

    const core = makeMuseControllerCore({
      stateDir: NodePath.join(root, "state"),
      gateway: {
        capabilities: async () => ({ projects: [], providers: [], commands: [] }),
      } as never,
      pickAddress: () => undefined,
      screenshotRoot: () => root,
    });
    const after = await core.deletePreviousScreenshots(previousFolder);
    expect(after.folders.map((folder) => folder.name)).toEqual([
      museScreenshotFolderName(currentVersion),
    ]);
    expect(NodeFS.existsSync(NodePath.join(root, previousFolder))).toBe(false);
    NodeFS.rmSync(root, { recursive: true, force: true });
  });
});
