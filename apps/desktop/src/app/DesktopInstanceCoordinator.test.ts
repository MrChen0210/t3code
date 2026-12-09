// @effect-diagnostics nodeBuiltinImport:off -- Tests exercise the real local IPC boundary.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import * as HostProcess from "@t3tools/shared/HostProcess";

import { openDesktopInstanceChannel } from "./DesktopInstanceCoordinator.ts";

const channelInput = (stateDir: string, platform: NodeJS.Platform) => ({
  stateDir,
  platform,
  tempDir: NodeOS.tmpdir(),
  userId: undefined,
  joinPath: NodePath.join,
});

const makeStateDir = Effect.sync(() =>
  NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-instance-")),
);

it.live("gives the first process the channel and forwards later launches as focus requests", () =>
  Effect.gen(function* () {
    const platform = yield* HostProcess.Platform;
    const stateDir = yield* makeStateDir;
    yield* Effect.gen(function* () {
      const focused = Promise.withResolvers<string>();
      const primary = yield* Effect.promise(() =>
        openDesktopInstanceChannel(channelInput(stateDir, platform)),
      );
      assert.isTrue(primary.primary);
      primary.onFocus(() => focused.resolve("primary"));

      const secondary = yield* Effect.promise(() =>
        openDesktopInstanceChannel(channelInput(stateDir, platform)),
      );
      assert.isFalse(secondary.primary);
      assert.equal(yield* Effect.promise(() => focused.promise), "primary");

      yield* Effect.promise(() => secondary.close());
      yield* Effect.promise(() => primary.close());
    }).pipe(
      Effect.ensuring(Effect.sync(() => NodeFS.rmSync(stateDir, { recursive: true, force: true }))),
    );
  }),
);

it.live("replays a focus request that arrived before the primary registered its window", () =>
  Effect.gen(function* () {
    const platform = yield* HostProcess.Platform;
    const stateDir = yield* makeStateDir;
    yield* Effect.gen(function* () {
      const primary = yield* Effect.promise(() =>
        openDesktopInstanceChannel(channelInput(stateDir, platform)),
      );
      const secondary = yield* Effect.promise(() =>
        openDesktopInstanceChannel(channelInput(stateDir, platform)),
      );
      const focused = Promise.withResolvers<string>();
      primary.onFocus(() => focused.resolve("primary"));
      assert.equal(yield* Effect.promise(() => focused.promise), "primary");

      yield* Effect.promise(() => secondary.close());
      yield* Effect.promise(() => primary.close());
    }).pipe(
      Effect.ensuring(Effect.sync(() => NodeFS.rmSync(stateDir, { recursive: true, force: true }))),
    );
  }),
);
