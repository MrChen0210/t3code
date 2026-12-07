import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, MagpiePreview } from "@t3tools/contracts";
import { useRef, useState } from "react";
import { View } from "react-native";
import { T, useGT } from "gt-react-native";

import { ProviderIcon } from "../../components/ProviderIcon";
import { AppText as Text } from "../../components/ui/AppText";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";

export function MagpieProviderImport({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const previewMagpie = useAtomCommand(serverEnvironment.magpiePreview, { reportFailure: false });
  const importMagpie = useAtomCommand(serverEnvironment.magpieImport, { reportFailure: false });
  const canPreview = useAtomValue(serverEnvironment.magpiePreview.permissionAtom(environmentId));
  const canImport = useAtomValue(serverEnvironment.magpieImport.permissionAtom(environmentId));
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<MagpiePreview | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [autoSync, setAutoSync] = useState(false);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function loadPreview() {
    if (pendingRef.current || !canPreview) return;
    pendingRef.current = true;
    setOpen(true);
    setPreview(null);
    setSelected(new Set());
    setError(null);
    setNotice(null);
    setPending(true);
    const result = await previewMagpie({ environmentId, input: {} });
    pendingRef.current = false;
    setPending(false);
    if (result._tag === "Success") {
      setPreview(result.value);
      // New, non-native groups start selected; imported ones cannot be imported twice.
      setSelected(
        new Set(result.value.groups.filter((group) => !group.imported).map((group) => group.key)),
      );
      setAutoSync(true);
    } else setError(gt`Could not load Magpie providers from this device.`);
  }

  async function apply(keys: readonly string[], sync: boolean, importing: boolean) {
    if (pendingRef.current || !canImport || keys.length === 0) return;
    pendingRef.current = true;
    setPending(true);
    setError(null);
    setNotice(null);
    const result = await importMagpie({
      environmentId,
      input: { keys: [...keys], autoSync: sync },
    });
    pendingRef.current = false;
    setPending(false);
    if (result._tag === "Failure") {
      setError(gt`Could not apply Magpie provider changes.`);
      return;
    }
    setPreview(result.value);
    const applied = new Set(
      result.value.groups
        .filter((group) => group.imported && group.autoSync === sync)
        .map((group) => group.key),
    );
    setSelected((current) => new Set([...current].filter((key) => !applied.has(key))));
    if (result.value.status !== "ready" || keys.some((key) => !applied.has(key))) {
      setError(gt`Some Magpie provider changes could not be applied.`);
    } else {
      setNotice(importing ? gt`Magpie providers imported.` : gt`Auto-sync updated.`);
    }
  }

  if (!canPreview) return null;
  if (!open) {
    return (
      <ListActionRow
        icon="arrow.down"
        label={gt`Import from Magpie`}
        onPress={() => void loadPreview()}
      />
    );
  }

  const ready = preview?.status === "ready";
  const selectedKeys = ready
    ? preview.groups
        .filter((group) => !group.imported && selected.has(group.key))
        .map((group) => group.key)
    : [];
  const hasNewProviders = ready && preview.groups.some((group) => !group.imported);

  return (
    <View className="border-t border-border-subtle">
      <ListActionRow
        icon="chevron.up"
        label={gt`Close Magpie import`}
        loading={pending}
        onPress={() => setOpen(false)}
      />
      {preview?.status === "unavailable" ? (
        <Text className="px-4 py-2 text-sm text-foreground-muted">
          <T>Magpie is not running or cannot be reached. Open Magpie, then retry.</T>
        </Text>
      ) : null}
      {ready ? (
        <>
          <Text className="px-4 py-2 text-sm text-foreground-muted">
            <T>Select groups to import. Each group becomes a Codex provider.</T>
          </Text>
          {preview.legacyAggregate ? (
            <Text className="px-4 py-2 text-sm text-foreground-muted">
              <T>
                A legacy combined Magpie provider was left unchanged and may show the same models
                twice. Disable or remove it yourself if you switch to these providers.
              </T>
            </Text>
          ) : null}
          {preview.groups.length === 0 ? (
            <Text className="px-4 py-2 text-sm text-foreground-muted">
              <T>No compatible Magpie providers were found.</T>
            </Text>
          ) : null}
          {preview.groups.map((group) => (
            <ListToggleRow
              key={group.key}
              leading={<ProviderIcon provider="codex" magpieKey={group.key} size={18} />}
              label={group.imported ? gt`Auto-sync ${{ group: group.name }}` : group.name}
              description={group.models.map((model) => model.name).join(", ")}
              value={group.imported ? group.autoSync : selected.has(group.key)}
              disabled={pending || !canImport}
              onValueChange={(checked) => {
                if (group.imported) {
                  void apply([group.key], checked, false);
                  return;
                }
                setSelected((current) => {
                  const next = new Set(current);
                  if (checked) next.add(group.key);
                  else next.delete(group.key);
                  return next;
                });
              }}
            />
          ))}
          {preview.skipped.length > 0 ? (
            <Text className="px-4 py-2 text-sm text-foreground-muted">
              {gt`Skipped ${{ groups: preview.skipped.join(", ") }}: T3 Code already has native providers, so there is no need to import them again from Magpie. Use the native T3 Code providers instead.`}
            </Text>
          ) : null}
          {hasNewProviders ? (
            <>
              <ListToggleRow
                label={gt`Auto-sync new providers`}
                description={gt`Keep their model lists up to date with Magpie.`}
                value={autoSync}
                disabled={pending || !canImport}
                onValueChange={setAutoSync}
              />
              <ListActionRow
                icon="arrow.down"
                label={gt`Import selected providers`}
                disabled={pending || !canImport || selectedKeys.length === 0}
                onPress={() => void apply(selectedKeys, autoSync, true)}
              />
            </>
          ) : null}
        </>
      ) : (
        <ListActionRow
          icon="arrow.clockwise"
          label={gt`Refresh list`}
          disabled={pending}
          onPress={() => void loadPreview()}
        />
      )}
      {error ? (
        <Text accessibilityRole="alert" className="px-4 py-2 text-sm text-danger-foreground">
          {error}
        </Text>
      ) : null}
      {notice ? (
        <Text accessibilityLiveRegion="polite" className="px-4 py-2 text-sm text-foreground-muted">
          {notice}
        </Text>
      ) : null}
    </View>
  );
}
