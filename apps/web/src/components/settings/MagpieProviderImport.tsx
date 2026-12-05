import {
  AuthProvidersManageScope,
  type EnvironmentId,
  type MagpiePreview,
} from "@t3tools/contracts";
import { DownloadIcon } from "lucide-react";
import { useId, useRef, useState } from "react";
import { T, useGT } from "gt-react";

import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { Dialog, DialogTrigger } from "../ui/dialog";
import { Switch } from "../ui/switch";
import { WizardFooter, WizardHeader, WizardPanel, WizardPopup } from "../ui/wizard";

export function MagpieProviderImport({
  environmentId,
  environmentLabel,
  disabled,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const [open, setOpen] = useState(false);
  const previewMagpie = useAtomCommand(serverEnvironment.magpiePreview, {
    reportFailure: false,
  });
  const importMagpie = useAtomCommand(serverEnvironment.magpieImport, {
    reportFailure: false,
  });
  const [preview, setPreview] = useState<MagpiePreview | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
  const [autoSync, setAutoSync] = useState(false);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const autoSyncId = useId();

  async function loadPreview() {
    if (pendingRef.current || disabled) return;
    pendingRef.current = true;
    setPending(true);
    setError(null);
    setNotice(null);
    setPreview(null);
    setSelected(new Set());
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
    if (
      pendingRef.current ||
      disabled ||
      keys.length === 0 ||
      !readEnvironmentScope(environmentId, AuthProvidersManageScope)
    )
      return;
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

  const ready = preview?.status === "ready";
  const selectedKeys = ready
    ? preview.groups
        .filter((group) => !group.imported && selected.has(group.key))
        .map((group) => group.key)
    : [];
  const hasNewProviders = ready && preview.groups.some((group) => !group.imported);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pendingRef.current || (next && disabled)) return;
        setOpen(next);
        if (next) void loadPreview();
      }}
    >
      <DialogTrigger render={<Button size="sm" variant="outline" disabled={disabled} />}>
        <DownloadIcon aria-hidden />
        <T>Import from Magpie</T>
      </DialogTrigger>
      <WizardPopup showCloseButton={!pending}>
        <WizardHeader
          title={gt`Import from Magpie`}
          description={gt`Select Magpie groups on ${{ device: environmentLabel }}. Each group becomes a Codex provider.`}
        />
        <WizardPanel>
          {pending && preview === null ? (
            <p role="status" className="text-sm text-muted-foreground">
              <T>Looking for Magpie providers…</T>
            </p>
          ) : null}
          {preview?.status === "unavailable" ? (
            <p className="text-sm text-muted-foreground">
              <T>Magpie is not running or cannot be reached. Open Magpie, then retry.</T>
            </p>
          ) : null}
          {ready ? (
            <div className="space-y-4">
              {preview.legacyAggregate ? (
                <p className="rounded-lg border border-border/70 bg-muted/30 p-3 text-sm text-muted-foreground">
                  <T>
                    A legacy combined Magpie provider was left unchanged and may show the same
                    models twice. Disable or remove it yourself if you switch to these providers.
                  </T>
                </p>
              ) : null}
              {preview.groups.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  {preview.skipped.length > 0
                    ? gt`Nothing can be imported: every provider Magpie offers is already available natively in T3 Code.`
                    : gt`No enabled models were found in Magpie. Enable providers in Magpie, then retry.`}
                </p>
              ) : (
                <ul
                  aria-label={gt`Magpie provider groups`}
                  className="divide-y divide-border/70 rounded-lg border border-border/70"
                >
                  {preview.groups.map((group) => (
                    <li key={group.key} className="flex items-start gap-3 px-3 py-3">
                      {group.imported ? null : (
                        <div className="pt-0.5">
                          <Checkbox
                            aria-label={gt`Select ${{ group: group.name }}`}
                            checked={selected.has(group.key)}
                            disabled={pending || disabled}
                            onCheckedChange={(checked) => {
                              setSelected((current) => {
                                const next = new Set(current);
                                if (checked) next.add(group.key);
                                else next.delete(group.key);
                                return next;
                              });
                            }}
                          />
                        </div>
                      )}
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="break-words text-sm font-medium">{group.name}</p>
                          {group.imported ? (
                            <Badge size="sm" variant="secondary">
                              <T>Imported</T>
                            </Badge>
                          ) : null}
                        </div>
                        <p className="break-words text-xs text-muted-foreground">
                          {group.models.map((model) => model.name).join(", ")}
                        </p>
                      </div>
                      {group.imported ? (
                        <label className="flex shrink-0 items-center gap-2 self-center text-xs text-muted-foreground">
                          <T>Auto-sync</T>
                          <Switch
                            aria-label={gt`Auto-sync ${{ group: group.name }}`}
                            size="sm"
                            checked={group.autoSync}
                            disabled={pending || disabled}
                            onCheckedChange={(checked) => void apply([group.key], checked, false)}
                          />
                        </label>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
              {preview.skipped.length > 0 ? (
                <p className="break-words text-xs text-muted-foreground">
                  {gt`Skipped ${{ groups: preview.skipped.join(", ") }}: T3 Code already has native providers, so there is no need to import them again from Magpie. Use the native T3 Code providers instead.`}
                </p>
              ) : null}
              {hasNewProviders ? (
                <div className="flex items-center justify-between gap-4 rounded-lg border border-border/70 px-3 py-2.5">
                  <div className="space-y-0.5">
                    <label htmlFor={autoSyncId} className="text-sm font-medium">
                      <T>Auto-sync new providers</T>
                    </label>
                    <p className="text-xs text-muted-foreground">
                      <T>Keep their model lists up to date with Magpie.</T>
                    </p>
                  </div>
                  <Switch
                    id={autoSyncId}
                    checked={autoSync}
                    disabled={pending || disabled}
                    onCheckedChange={setAutoSync}
                  />
                </div>
              ) : null}
            </div>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          {notice ? (
            <p role="status" className="text-sm text-muted-foreground">
              {notice}
            </p>
          ) : null}
        </WizardPanel>
        <WizardFooter>
          <Button size="sm" variant="ghost-muted" disabled={pending} onClick={() => setOpen(false)}>
            <T>Back</T>
          </Button>
          {!ready ? (
            <Button
              size="sm"
              variant="outline"
              disabled={pending || disabled}
              onClick={() => void loadPreview()}
            >
              <T>Refresh list</T>
            </Button>
          ) : (
            <Button
              size="sm"
              disabled={pending || disabled || !hasNewProviders || selectedKeys.length === 0}
              onClick={() => void apply(selectedKeys, autoSync, true)}
            >
              <T>Import selected providers</T>
            </Button>
          )}
        </WizardFooter>
      </WizardPopup>
    </Dialog>
  );
}
