import { AuthTerminalOperateScope, type EnvironmentId } from "@t3tools/contracts";
import { isLoopbackHost } from "@t3tools/shared/preview";
import { msg } from "gt-react";

import { isElectron } from "~/env";
import { m } from "~/i18n/messages";
import { readLocalApi } from "~/localApi";
import {
  readEnvironment,
  useEnvironment,
  type EnvironmentPresentation,
} from "~/state/environments";
import {
  canForwardPorts,
  forwardedUrl,
  forwardPort,
  readForwardLocality,
  useForwardLocality,
  type ForwardLocality,
} from "~/state/portForwards";
import { readEnvironmentScope, useEnvironmentScope } from "~/state/session";

import {
  resolveReachableExternalServerUrl,
  tunnelsEnvironmentLoopback,
} from "./browserTargetResolver";

/** The port of an http(s) URL on localhost, 127.0.0.1 or ::1; null for any other URL. */
export function loopbackWebPort(url: string): number | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (!isLoopbackHost(parsed.hostname)) return null;
    return Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80));
  } catch {
    return null;
  }
}

interface SystemBrowserOpenInput {
  readonly environmentId: EnvironmentId | null;
  readonly url: string;
  readonly environment: EnvironmentPresentation | null;
  readonly forwardable: boolean;
  readonly locality: ForwardLocality;
}

/**
 * Opens a URL from an environment's output in the system browser. That browser reaches another
 * machine's loopback only through a desktop forward or the environment's private address, so
 * those URLs open through one or not at all.
 */
async function openSystemBrowserUrl(input: SystemBrowserOpenInput): Promise<void> {
  const api = readLocalApi();
  if (!api) throw new Error(m(msg("Link opening is unavailable.")));
  const port = loopbackWebPort(input.url);
  if (input.environmentId === null || port === null) {
    await api.shell.openExternal(input.url);
    return;
  }
  const unreachable = () =>
    new Error(
      m(
        msg`localhost:${{ port }} runs on another machine, and port forwarding isn't available for it right now.`,
      ),
    );
  if (!isElectron) {
    // No forward on the web: use the environment's own private address, or refuse.
    let reachable: string;
    try {
      reachable = resolveReachableExternalServerUrl(input.environmentId, input.url);
    } catch {
      throw unreachable();
    }
    await api.shell.openExternal(reachable);
    return;
  }
  if (input.locality === "local" || !tunnelsEnvironmentLoopback(input.environment?.entry.target)) {
    await api.shell.openExternal(input.url);
    return;
  }
  if (!input.forwardable) throw unreachable();
  // Starting a forward runs the probe; only a confirmed local environment opens directly.
  const forward = await forwardPort(input.environmentId, port);
  await api.shell.openExternal(forwardedUrl(forward, input.url));
}

/** Opens a URL in the system browser from code that runs outside React. */
export function openUrlInSystemBrowser(
  environmentId: EnvironmentId | null,
  url: string,
): Promise<void> {
  const environment = environmentId === null ? null : readEnvironment(environmentId);
  const forwardable =
    environmentId !== null &&
    readEnvironmentScope(environmentId, AuthTerminalOperateScope) &&
    environment?.connection.phase === "connected" &&
    canForwardPorts(environment);
  return openSystemBrowserUrl({
    environmentId,
    url,
    environment,
    forwardable,
    locality:
      environmentId === null || !forwardable ? "unknown" : readForwardLocality(environmentId),
  });
}

/** A callback that opens URLs from one environment in the system browser. */
export function useOpenInSystemBrowser(
  environmentId: EnvironmentId | null,
): (url: string) => Promise<void> {
  const environment = useEnvironment(environmentId);
  const forwardable =
    useEnvironmentScope(environmentId, AuthTerminalOperateScope) &&
    environment?.connection.phase === "connected" &&
    canForwardPorts(environment);
  const locality = useForwardLocality(forwardable ? environmentId : null);
  return async (url) =>
    openSystemBrowserUrl({ environmentId, url, environment, forwardable, locality });
}
