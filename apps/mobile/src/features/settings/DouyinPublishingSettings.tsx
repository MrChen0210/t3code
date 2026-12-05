import { useAtomValue } from "@effect/atom-react";
import type { DouyinStatus, EnvironmentId } from "@t3tools/contracts";
import { useEffect, useRef, useState } from "react";
import { Image, View } from "react-native";
import { T, useGT } from "gt-react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

async function pollLogin(
  check: () => Promise<{ readonly pending: boolean; readonly retryAfterSeconds: number }>,
  isActive: () => boolean,
  onFinished: () => Promise<void>,
): Promise<void> {
  let delay = 3;
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, Math.max(1, delay) * 1_000));
    if (!isActive()) return;
    const result = await check();
    if (!isActive()) return;
    if (result.pending) {
      delay = result.retryAfterSeconds;
      continue;
    }
    await onFinished();
    return;
  }
}

export function DouyinPublishingSettings({
  environmentId,
}: {
  readonly environmentId: EnvironmentId;
}) {
  const gt = useGT();
  const statusCommand = useAtomCommand(serverEnvironment.douyinStatus, { reportFailure: false });
  const installCommand = useAtomCommand(serverEnvironment.douyinInstall, { reportFailure: false });
  const loginBegin = useAtomCommand(serverEnvironment.douyinLoginBegin, { reportFailure: false });
  const loginComplete = useAtomCommand(serverEnvironment.douyinLoginComplete, {
    reportFailure: false,
  });
  const logoutCommand = useAtomCommand(serverEnvironment.douyinLogout, { reportFailure: false });
  const canManage = useAtomValue(serverEnvironment.douyinStatus.permissionAtom(environmentId));
  const [status, setStatus] = useState<DouyinStatus | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pollToken = useRef(0);
  const input = { environmentId, input: {} } as const;

  async function refresh() {
    const result = await statusCommand(input);
    if (result._tag === "Success") setStatus(result.value);
    else setError(gt`Could not read the Douyin CLI status.`);
  }

  // Initial read only; later reads follow a user action.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors the host CLI's state at mount
  useEffect(() => {
    // oxlint-disable-next-line react/exhaustive-effect-dependencies react/set-state-in-effect -- reads the CLI once at mount
    void refresh();
    const token = pollToken.current;
    return () => {
      if (pollToken.current === token) pollToken.current += 1;
    };
  }, [environmentId]);

  function poll() {
    const token = pollToken.current + 1;
    pollToken.current = token;
    void pollLogin(
      async () => {
        const result = await loginComplete(input);
        return {
          pending: result._tag === "Success" && result.value.state === "waitingForScan",
          retryAfterSeconds: result._tag === "Success" ? (result.value.retryAfterSeconds ?? 3) : 3,
        };
      },
      () => pollToken.current === token,
      async () => {
        setQr(null);
        await refresh();
      },
    );
  }

  async function install() {
    setPending(true);
    setError(null);
    const result = await installCommand(input);
    setPending(false);
    if (result._tag === "Success") setStatus(result.value);
    else setError(gt`Installing the Douyin CLI failed. Retry or install it on a computer.`);
  }

  async function login() {
    setPending(true);
    setError(null);
    const result = await loginBegin(input);
    setPending(false);
    if (result._tag === "Failure") {
      setError(gt`Could not start Douyin login.`);
      return;
    }
    setQr(result.value.qrImageDataUrl ?? null);
    poll();
  }

  async function logout() {
    setPending(true);
    const result = await logoutCommand(input);
    setPending(false);
    if (result._tag === "Success") setStatus(result.value);
  }

  if (!canManage) return null;

  return (
    <View className="border-t border-border-subtle px-4 py-3">
      <Text className="text-sm font-medium">
        <T>Douyin Open Platform</T>
      </Text>
      <Text className="mt-1 text-xs text-foreground-muted">
        {status?.install === "installed"
          ? gt`CLI ${{ version: status.cliVersion ?? gt`unknown` }} · ${{ state: status.login }}`
          : gt`The Douyin CLI is not installed on this machine.`}
      </Text>
      {status?.install === "installed" && status.login === "signedIn" ? (
        <>
          <Text className="mt-1 text-xs text-foreground-muted">
            <T>Two-step publishing is available in the desktop app.</T>
          </Text>
          <ListActionRow
            icon="arrow.right"
            label={gt`Sign out of Douyin`}
            onPress={() => void logout()}
          />
        </>
      ) : null}
      {qr ? (
        <View className="mt-2 items-start gap-2">
          <Image
            source={{ uri: qr }}
            accessibilityLabel={gt`Douyin login QR code`}
            style={{ width: 160, height: 160 }}
          />
          <Text className="text-xs text-foreground-muted">
            <T>Scan with Douyin, then wait for this screen to update.</T>
          </Text>
        </View>
      ) : null}
      {status?.install !== "installed" ? (
        <ListActionRow
          icon="arrow.down"
          label={pending ? gt`Installing…` : gt`Download and install`}
          disabled={pending}
          onPress={() => void install()}
        />
      ) : status.login !== "signedIn" ? (
        <ListActionRow
          icon="person.crop.circle"
          label={pending ? gt`Starting…` : gt`Sign in with Douyin`}
          disabled={pending}
          onPress={() => void login()}
        />
      ) : null}
      {error ? <Text className="mt-2 text-xs text-danger-foreground">{error}</Text> : null}
    </View>
  );
}
