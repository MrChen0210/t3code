import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, MuseControllerStatus } from "@t3tools/contracts";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { T, useGT } from "gt-react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

/**
 * The Muse controller is a private Tailscale-only HTTP entrypoint for the cloud Muse
 * assistant. Mobile is status-first: it shows and toggles the same state without the
 * desktop-only key rotation controls; model switching is driven through the controller API.
 */
export function MuseControllerSettings({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const statusCommand = useAtomCommand(serverEnvironment.museStatus, { reportFailure: false });
  const configureCommand = useAtomCommand(serverEnvironment.museConfigure, {
    reportFailure: false,
  });
  const canManage = useAtomValue(serverEnvironment.museStatus.permissionAtom(environmentId));
  const [status, setStatus] = useState<MuseControllerStatus | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    const result = await statusCommand({ environmentId, input: {} });
    if (result?._tag === "Success") {
      setStatus(result.value);
      setError(result.value.error ?? null);
    } else {
      setError(gt`Could not read the Muse controller status.`);
    }
  }

  // Initial read only; later reads follow a user action.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors the host controller state at mount
  useEffect(() => {
    // oxlint-disable-next-line react/exhaustive-effect-dependencies react/set-state-in-effect -- reads the controller once at mount
    void refresh();
  }, [environmentId]);

  async function toggle() {
    setPending(true);
    setError(null);
    const result = await configureCommand({
      environmentId,
      input: { enabled: status?.enabled !== true },
    });
    setPending(false);
    if (result?._tag === "Success") {
      setStatus(result.value);
      if (result.value.error) setError(result.value.error);
    } else {
      setError(gt`Could not update the Muse controller.`);
    }
  }

  if (!canManage) return null;

  const enabled = status?.enabled === true;
  const stateLabel =
    status === null
      ? gt`Checking`
      : !enabled
        ? gt`Disabled`
        : status.listening
          ? gt`Listening`
          : gt`Not listening`;

  return (
    <View className="border-t border-border-subtle px-4 py-3">
      <Text className="text-sm font-medium">
        <T>Muse controller</T>
      </Text>
      <Text className="mt-1 text-xs text-foreground-muted">
        {gt`Private Tailscale-only entrypoint for the cloud Muse assistant · Full access · ${stateLabel}`}
      </Text>
      {status?.address ? (
        <Text className="mt-1 text-xs text-foreground-muted">
          {gt`Address ${status.address}:${String(status.port)}`}
        </Text>
      ) : null}
      <ListActionRow
        icon="bolt.circle"
        label={pending ? gt`Working…` : enabled ? gt`Disable` : gt`Enable`}
        disabled={pending}
        onPress={() => void toggle()}
      />
      {error ? <Text className="mt-2 text-xs text-danger-foreground">{error}</Text> : null}
    </View>
  );
}
