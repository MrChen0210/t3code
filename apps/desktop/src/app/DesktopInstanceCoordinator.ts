// @effect-diagnostics nodeBuiltinImport:off globalTimers:off -- A named pipe is the cross-profile single-instance boundary.
import * as NodeFSP from "node:fs/promises";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { resolveDesktopAppControlAddress } from "@t3tools/shared/desktopAppControl";
import * as HostProcess from "@t3tools/shared/HostProcess";

import * as ElectronApp from "../electron/ElectronApp.ts";
import * as DesktopEnvironment from "./DesktopEnvironment.ts";

const FOCUS_REQUEST = '{"type":"focus"}\n';
const FOCUS_ACK = '{"ok":true}\n';
const CONNECT_TIMEOUT_MS = 2_000;

export class DesktopInstanceCoordinatorError extends Schema.TaggedError<DesktopInstanceCoordinatorError>()(
  "DesktopInstanceCoordinatorError",
  {
    address: Schema.String,
    cause: Schema.Defect(),
  },
) {
  override get message(): string {
    return `Could not coordinate the desktop main window at ${this.address}.`;
  }
}

export interface DesktopInstanceChannel {
  readonly primary: boolean;
  readonly onFocus: (handler: () => void) => void;
  readonly close: () => Promise<void>;
}

function connectOnce(address: string): Promise<NodeNet.Socket | null> {
  return new Promise((resolve) => {
    const socket = NodeNet.connect(address);
    let settled = false;
    const finish = (value: NodeNet.Socket | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (value === null) socket.destroy();
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), CONNECT_TIMEOUT_MS);
    socket.once("connect", () => finish(socket));
    socket.once("error", () => finish(null));
  });
}

function sendFocusRequest(socket: NodeNet.Socket): Promise<void> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      resolve();
    };
    const timer = setTimeout(finish, CONNECT_TIMEOUT_MS);
    socket.setEncoding("utf8");
    socket.once("data", finish);
    socket.once("error", finish);
    socket.once("close", finish);
    socket.write(FOCUS_REQUEST);
  });
}

function listen(address: string): Promise<NodeNet.Server> {
  return new Promise((resolve, reject) => {
    const server = NodeNet.createServer();
    const onError = (error: Error) => {
      server.removeListener("listening", onListening);
      reject(error);
    };
    const onListening = () => {
      server.removeListener("error", onError);
      resolve(server);
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(address);
  });
}

async function isAddressInUse(error: unknown): Promise<boolean> {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error.code === "EADDRINUSE" || error.code === "EEXIST")
  );
}

/**
 * The first process owns a named pipe keyed on the T3 state directory. Every later process
 * connects to it, asks the primary to focus its existing main window, and exits without opening
 * a window or starting a backend. This survives different Electron profile overrides.
 */
export async function openDesktopInstanceChannel(input: {
  readonly stateDir: string;
  readonly platform: NodeJS.Platform;
  readonly tempDir: string;
  readonly userId: number | undefined;
  readonly joinPath: (...segments: readonly string[]) => string;
}): Promise<DesktopInstanceChannel> {
  const { address, directory } = resolveDesktopAppControlAddress({
    ...input,
    namePrefix: "t3code-main",
  });

  const existing = await connectOnce(address);
  if (existing !== null) {
    await sendFocusRequest(existing);
    return { primary: false, onFocus: () => undefined, close: async () => undefined };
  }

  if (directory !== null) {
    await NodeFSP.mkdir(directory, { recursive: true, mode: 0o700 });
  }

  let server: NodeNet.Server;
  try {
    server = await listen(address);
  } catch (error) {
    if (!(await isAddressInUse(error))) throw error;
    // The owner can start listening between our probe and our bind. Ask it to focus instead.
    const raced = await connectOnce(address);
    if (raced === null) {
      if (directory !== null) await NodeFSP.rm(address, { force: true }).catch(() => undefined);
      server = await listen(address);
    } else {
      await sendFocusRequest(raced);
      return { primary: false, onFocus: () => undefined, close: async () => undefined };
    }
  }

  const handlers = new Set<() => void>();
  let pendingFocus = false;
  const sockets = new Set<NodeNet.Socket>();

  const focus = () => {
    if (handlers.size === 0) {
      pendingFocus = true;
      return;
    }
    for (const handler of handlers) handler();
  };

  server.on("connection", (socket) => {
    sockets.add(socket);
    socket.setEncoding("utf8");
    socket.setTimeout(CONNECT_TIMEOUT_MS, () => socket.destroy());
    let buffer = "";
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      if (buffer.length > 1024 || !buffer.includes("\n")) return;
      const line = buffer.slice(0, buffer.indexOf("\n"));
      socket.setTimeout(0);
      let message: unknown;
      try {
        message = JSON.parse(line);
      } catch {
        socket.destroy();
        return;
      }
      if (
        typeof message !== "object" ||
        message === null ||
        (message as { type?: unknown }).type !== "focus"
      ) {
        socket.destroy();
        return;
      }
      focus();
      socket.end(FOCUS_ACK);
    });
    socket.on("error", () => socket.destroy());
    socket.on("close", () => sockets.delete(socket));
  });
  server.on("error", () => undefined);

  return {
    primary: true,
    onFocus: (handler) => {
      handlers.add(handler);
      if (pendingFocus) {
        pendingFocus = false;
        handler();
      }
    },
    close: async () => {
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      server.removeAllListeners();
      if (directory !== null) await NodeFSP.rm(address, { force: true }).catch(() => undefined);
    },
  };
}

export class DesktopInstanceCoordinator extends Context.Service<
  DesktopInstanceCoordinator,
  {
    readonly onFocusRequest: (handler: () => void) => Effect.Effect<void>;
  }
>()("@t3tools/desktop/app/DesktopInstanceCoordinator") {}

const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const path = yield* Path.Path;
  const electronApp = yield* ElectronApp.ElectronApp;
  const userId = yield* HostProcess.UserId;
  const address = resolveDesktopAppControlAddress({
    stateDir: path.resolve(environment.stateDir),
    platform: environment.platform,
    tempDir: NodeOS.tmpdir(),
    userId,
    joinPath: path.join,
    namePrefix: "t3code-main",
  });
  const channel = yield* Effect.tryPromise({
    try: () =>
      openDesktopInstanceChannel({
        stateDir: path.resolve(environment.stateDir),
        platform: environment.platform,
        tempDir: NodeOS.tmpdir(),
        userId,
        joinPath: path.join,
      }),
    catch: (cause) => new DesktopInstanceCoordinatorError({ address: address.address, cause }),
  });

  if (!channel.primary) {
    yield* electronApp.quit;
    return yield* Effect.interrupt;
  }

  yield* Effect.addFinalizer(() =>
    Effect.promise(() => channel.close()).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("failed to close the desktop instance channel", {
          address: address.address,
          cause,
        }),
      ),
    ),
  );

  const onFocusRequest = Effect.fn("DesktopInstanceCoordinator.onFocusRequest")(
    (handler: () => void) => Effect.sync(() => channel.onFocus(handler)),
  );

  return DesktopInstanceCoordinator.of({ onFocusRequest });
});

export const layer = Layer.effect(DesktopInstanceCoordinator, make);
