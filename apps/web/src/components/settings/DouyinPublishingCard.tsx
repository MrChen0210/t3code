import {
  AuthProvidersManageScope,
  type DouyinDeclaration,
  type DouyinDraftInput,
  type DouyinStatus,
  type DouyinUploadResult,
  type DouyinVisibility,
  type EnvironmentId,
} from "@t3tools/contracts";
import { useAtomCommand } from "~/state/use-atom-command";
import { serverEnvironment } from "~/state/server";
import { readEnvironmentScope } from "~/state/session";
import { useEffect, useRef, useState } from "react";
import { T, useGT } from "gt-react";

import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Dialog, DialogTrigger } from "../ui/dialog";
import { Input } from "../ui/input";
import { WizardFooter, WizardHeader, WizardPanel, WizardPopup } from "../ui/wizard";

const DECLARATIONS: ReadonlyArray<DouyinDeclaration> = [
  "aiGenerated",
  "marketing",
  "repost",
  "fictional",
  "personalView",
];

type Step = "draft" | "uploading" | "confirm" | "publishing" | "done";

const emptyDraft = (): DouyinDraftInput => ({
  videoPath: "",
  title: "",
  description: "",
  topics: [],
  visibility: "public",
  declarations: [],
  rightsConfirmed: false,
  complianceAccepted: false,
});

export function DouyinPublishingCard({
  environmentId,
  environmentLabel,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
}) {
  const gt = useGT();
  const declarationLabel = (id: DouyinDeclaration) =>
    id === "aiGenerated"
      ? gt`AI-generated content`
      : id === "marketing"
        ? gt`Marketing or promotion`
        : id === "repost"
          ? gt`Reposted content`
          : id === "fictional"
            ? gt`Fictional performance`
            : gt`Personal opinion`;
  const statusCommand = useAtomCommand(serverEnvironment.douyinStatus, { reportFailure: false });
  const installCommand = useAtomCommand(serverEnvironment.douyinInstall, { reportFailure: false });
  const loginBegin = useAtomCommand(serverEnvironment.douyinLoginBegin, { reportFailure: false });
  const loginComplete = useAtomCommand(serverEnvironment.douyinLoginComplete, {
    reportFailure: false,
  });
  const logoutCommand = useAtomCommand(serverEnvironment.douyinLogout, { reportFailure: false });
  const uploadCommand = useAtomCommand(serverEnvironment.douyinUpload, { reportFailure: false });
  const publishCommand = useAtomCommand(serverEnvironment.douyinPublish, { reportFailure: false });
  const canManage = readEnvironmentScope(environmentId, AuthProvidersManageScope);

  const [status, setStatus] = useState<DouyinStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [qr, setQr] = useState<{ image: string; retryAfterSeconds: number } | null>(null);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [step, setStep] = useState<Step>("draft");
  const [draft, setDraft] = useState<DouyinDraftInput>(emptyDraft);
  const [topicsText, setTopicsText] = useState("");
  const [uploaded, setUploaded] = useState<DouyinUploadResult | null>(null);
  const [publishResult, setPublishResult] = useState<string | null>(null);
  const idempotencyKey = useRef("");
  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const commandInput = { environmentId, input: {} } as const;

  async function refreshStatus() {
    const result = await statusCommand(commandInput);
    if (result._tag === "Success") {
      setStatus(result.value);
      setError(null);
    } else {
      setError(gt`Could not read the Douyin CLI status.`);
    }
  }

  // Initial status only; every later refresh follows a user action.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors the host CLI's state at mount
  useEffect(() => {
    // oxlint-disable-next-line react/exhaustive-effect-dependencies react/set-state-in-effect -- reads the CLI once at mount
    void refreshStatus();
  }, [environmentId]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the host login poll on unmount
  useEffect(
    () => () => {
      if (pollTimer.current !== null) clearTimeout(pollTimer.current);
    },
    [],
  );

  const scheduleComplete = (retryAfterSeconds: number) => {
    if (pollTimer.current !== null) clearTimeout(pollTimer.current);
    pollTimer.current = setTimeout(
      async () => {
        const result = await loginComplete(commandInput);
        if (result._tag === "Failure") {
          setQr(null);
          setError(gt`Douyin login did not finish. Start the scan again.`);
          await refreshStatus();
          return;
        }
        if (result.value.state === "waitingForScan") {
          setQr((current) =>
            current
              ? {
                  ...current,
                  retryAfterSeconds: result.value.retryAfterSeconds ?? current.retryAfterSeconds,
                }
              : current,
          );
          scheduleComplete(result.value.retryAfterSeconds ?? 3);
          return;
        }
        setQr(null);
        setStatus((current) => (current ? { ...current, login: result.value.state } : current));
        await refreshStatus();
      },
      Math.max(1, retryAfterSeconds) * 1_000,
    );
  };

  async function startLogin() {
    setError(null);
    setBusy(true);
    const result = await loginBegin(commandInput);
    setBusy(false);
    if (result._tag === "Failure" || result.value.state === "failed") {
      setError(gt`Could not start Douyin login. Check the CLI and retry.`);
      return;
    }
    const retryAfterSeconds = result.value.retryAfterSeconds ?? 3;
    setStatus((current) => (current ? { ...current, login: "waitingForScan" } : current));
    setQr({ image: result.value.qrImageDataUrl ?? "", retryAfterSeconds });
    scheduleComplete(retryAfterSeconds);
  }

  async function installCli() {
    setError(null);
    setBusy(true);
    const result = await installCommand(commandInput);
    setBusy(false);
    if (result._tag === "Failure") {
      setError(gt`Installing the Douyin CLI failed. Check the log and retry.`);
      await refreshStatus();
      return;
    }
    setStatus(result.value);
    if (result.value.install === "installFailed") {
      setError(gt`The official installer did not finish. Retry, or install the CLI manually.`);
    }
  }

  async function logout() {
    setConfirmLogout(false);
    setBusy(true);
    const result = await logoutCommand(commandInput);
    setBusy(false);
    if (result._tag === "Failure") {
      setError(gt`Could not sign out of Douyin.`);
      return;
    }
    setQr(null);
    setStatus(result.value);
  }

  const declarationsBlocked = draft.declarations.length > 0;
  const canUpload =
    canManage &&
    !busy &&
    draft.videoPath.trim().length > 0 &&
    draft.title.trim().length > 0 &&
    draft.rightsConfirmed &&
    draft.complianceAccepted &&
    !declarationsBlocked;

  async function upload() {
    if (!canUpload) return;
    setStep("uploading");
    setError(null);
    const result = await uploadCommand({
      environmentId,
      input: {
        draft: { ...draft, topics: topicsText.split(/[,，\s#]+/u).filter(Boolean) },
        idempotencyKey: idempotencyKey.current,
      },
    });
    if (result._tag === "Failure") {
      setStep("draft");
      setError(gt`The video did not upload. Check the file and the CLI status.`);
      return;
    }
    setUploaded(result.value);
    setStep("confirm");
  }

  async function publish() {
    if (!uploaded) return;
    setStep("publishing");
    setError(null);
    const result = await publishCommand({
      environmentId,
      input: { draftId: uploaded.draftId, confirmed: true },
    });
    if (result._tag === "Failure") {
      setStep("confirm");
      setError(gt`The publish request failed. Check Douyin before retrying.`);
      return;
    }
    setPublishResult(result.value.message ?? result.value.state);
    setStep("done");
    await refreshStatus();
  }

  function openPublishDialog() {
    setDraft(emptyDraft());
    setTopicsText("");
    setUploaded(null);
    setPublishResult(null);
    setStep("draft");
    setError(null);
    idempotencyKey.current = `douyin-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    setDialogOpen(true);
  }

  const installLabel =
    status?.install === "notInstalled"
      ? gt`Download and install`
      : status?.install === "installFailed"
        ? gt`Retry installation`
        : gt`Reinstall`;

  return (
    <section aria-labelledby="douyin-publishing-heading" className="space-y-3">
      <div className="space-y-1">
        <h2 id="douyin-publishing-heading" className="text-sm font-medium">
          <T>Tools and publishing channels</T>
        </h2>
        <p className="text-xs text-muted-foreground">
          <T>Local tools that publish outside T3. They never appear as model providers.</T>
        </p>
      </div>
      <div
        data-testid="douyin-card"
        data-douyin-install={status?.install ?? "loading"}
        data-douyin-login={status?.login ?? "loading"}
        className="rounded-lg border border-border/70 px-3 py-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-medium">
              <T>Douyin Open Platform</T>
            </p>
            <Badge size="sm" variant="secondary">
              {status === null ? (
                <T>Checking</T>
              ) : status.install === "notInstalled" ? (
                <T>Not installed</T>
              ) : status.install === "installFailed" ? (
                <T>Install failed</T>
              ) : status.login === "signedIn" ? (
                <T>Signed in</T>
              ) : status.login === "expired" ? (
                <T>Login expired</T>
              ) : status.login === "waitingForScan" || qr ? (
                <T>Waiting for scan</T>
              ) : (
                <T>Signed out</T>
              )}
            </Badge>
          </div>
          <p className="text-xs text-muted-foreground">
            <T>Two-step publishing: upload first, then confirm</T>
          </p>
        </div>
        <dl className="mt-2 grid gap-1 text-xs text-muted-foreground sm:grid-cols-2">
          <div className="flex gap-2">
            <dt>
              <T>CLI version</T>
            </dt>
            <dd data-testid="douyin-version">{status?.cliVersion ?? gt`Unknown`}</dd>
          </div>
          <div className="flex min-w-0 gap-2">
            <dt>
              <T>Install path</T>
            </dt>
            <dd className="truncate">{status?.cliPath ?? gt`Not found`}</dd>
          </div>
          <div className="flex gap-2">
            <dt>
              <T>Account</T>
            </dt>
            <dd>{status?.accountId ?? gt`Not signed in`}</dd>
          </div>
          <div className="flex gap-2">
            <dt>
              <T>Login expires</T>
            </dt>
            <dd>{status?.expiresAt ?? gt`Unknown`}</dd>
          </div>
        </dl>
        {status?.message ? (
          <p className="mt-2 text-xs text-muted-foreground">{status.message}</p>
        ) : null}
        {status?.installLog.length ? (
          <pre className="mt-2 max-h-24 overflow-auto rounded bg-muted/40 p-2 text-2xs text-muted-foreground">
            {status.installLog.join("\n")}
          </pre>
        ) : null}
        {error ? (
          <p role="alert" className="mt-2 text-xs text-destructive">
            {error}
          </p>
        ) : null}
        <div className="mt-3 flex flex-wrap gap-2">
          {status === null || status.install !== "installed" ? (
            <Button size="sm" disabled={!canManage || busy} onClick={() => void installCli()}>
              {busy ? <T>Installing…</T> : installLabel}
            </Button>
          ) : status.login === "signedIn" ? (
            confirmLogout ? (
              <>
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={busy}
                  onClick={() => void logout()}
                >
                  <T>Confirm sign out</T>
                </Button>
                <Button size="sm" variant="ghost-muted" onClick={() => setConfirmLogout(false)}>
                  <T>Cancel</T>
                </Button>
              </>
            ) : (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!canManage || busy}
                  onClick={openPublishDialog}
                >
                  <T>Publish a video</T>
                </Button>
                <Button size="sm" variant="ghost-muted" onClick={() => setConfirmLogout(true)}>
                  <T>Sign out</T>
                </Button>
              </>
            )
          ) : (
            <Button size="sm" disabled={!canManage || busy} onClick={() => void startLogin()}>
              {busy ? (
                <T>Starting…</T>
              ) : status.login === "expired" ? (
                <T>Scan again</T>
              ) : (
                <T>Sign in with Douyin</T>
              )}
            </Button>
          )}
          <Button
            size="sm"
            variant="ghost-muted"
            disabled={busy}
            onClick={() => void refreshStatus()}
          >
            <T>Check again</T>
          </Button>
        </div>
        {qr ? (
          <div className="mt-3 flex flex-wrap items-start gap-3 rounded-md border border-border/70 p-3">
            {qr.image ? (
              <img
                src={qr.image}
                alt={gt`Douyin login QR code`}
                className="size-36 rounded bg-white p-1"
              />
            ) : null}
            <div className="min-w-0 flex-1 space-y-1 text-xs text-muted-foreground">
              <p>
                <T>Scan with Douyin, then wait for this card to update.</T>
              </p>
              <p>{gt`Checking every ${{ seconds: qr.retryAfterSeconds }} seconds.`}</p>
              <Button
                size="sm"
                variant="ghost-muted"
                onClick={() => {
                  if (pollTimer.current !== null) clearTimeout(pollTimer.current);
                  setQr(null);
                  void refreshStatus();
                }}
              >
                <T>Cancel scan</T>
              </Button>
            </div>
          </div>
        ) : null}
      </div>

      <Dialog
        open={dialogOpen}
        onOpenChange={(next) =>
          step === "uploading" || step === "publishing" ? undefined : setDialogOpen(next)
        }
      >
        <DialogTrigger
          render={<button type="button" className="hidden" aria-hidden tabIndex={-1} />}
        />
        <WizardPopup showCloseButton={step !== "uploading" && step !== "publishing"}>
          <WizardHeader
            title={gt`Publish to Douyin`}
            description={gt`Uploading and publishing are separate steps on ${{ device: environmentLabel }}.`}
          />
          <WizardPanel>
            {step === "draft" || step === "uploading" ? (
              <div className="space-y-3">
                <label className="block space-y-1 text-xs">
                  <span className="font-medium">
                    <T>Video file path</T>
                  </span>
                  <Input
                    aria-label={gt`Video file absolute path`}
                    value={draft.videoPath}
                    disabled={step === "uploading"}
                    onChange={(event) => setDraft({ ...draft, videoPath: event.target.value })}
                  />
                  <span className="text-muted-foreground">
                    <T>Absolute path on the machine running T3. mp4, mov, webm, or m4v.</T>
                  </span>
                </label>
                <label className="block space-y-1 text-xs">
                  <span className="font-medium">
                    <T>Cover image path (optional)</T>
                  </span>
                  <Input
                    aria-label={gt`Cover image absolute path`}
                    value={draft.coverPath ?? ""}
                    disabled={step === "uploading"}
                    onChange={(event) =>
                      setDraft({ ...draft, coverPath: event.target.value || undefined })
                    }
                  />
                </label>
                <label className="block space-y-1 text-xs">
                  <span className="font-medium">
                    <T>Title</T>
                  </span>
                  <Input
                    aria-label={gt`Douyin title`}
                    value={draft.title}
                    maxLength={1000}
                    disabled={step === "uploading"}
                    onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                  />
                </label>
                <label className="block space-y-1 text-xs">
                  <span className="font-medium">
                    <T>Description</T>
                  </span>
                  <Input
                    aria-label={gt`Douyin description`}
                    value={draft.description ?? ""}
                    disabled={step === "uploading"}
                    onChange={(event) => setDraft({ ...draft, description: event.target.value })}
                  />
                  <span className="text-muted-foreground">
                    <T>
                      The CLI has no separate description field; review the title before publishing.
                    </T>
                  </span>
                </label>
                <label className="block space-y-1 text-xs">
                  <span className="font-medium">
                    <T>Topics</T>
                  </span>
                  <Input
                    aria-label={gt`Douyin topics`}
                    value={topicsText}
                    disabled={step === "uploading"}
                    onChange={(event) => setTopicsText(event.target.value)}
                  />
                </label>
                <label className="block space-y-1 text-xs">
                  <span className="font-medium">
                    <T>Visibility</T>
                  </span>
                  <select
                    aria-label={gt`Douyin visibility`}
                    className="h-8 w-full rounded-md border border-input bg-transparent px-2"
                    value={draft.visibility}
                    disabled={step === "uploading"}
                    onChange={(event) =>
                      setDraft({ ...draft, visibility: event.target.value as DouyinVisibility })
                    }
                  >
                    <option value="public">
                      <T>Everyone</T>
                    </option>
                    <option value="friends">
                      <T>Friends</T>
                    </option>
                    <option value="private">
                      <T>Only me</T>
                    </option>
                  </select>
                </label>
                <fieldset className="space-y-1 rounded-md border border-border/70 p-2">
                  <legend className="px-1 text-xs font-medium">
                    <T>Required declarations</T>
                  </legend>
                  {DECLARATIONS.map((declaration) => (
                    <label key={declaration} className="flex items-center gap-2 text-xs">
                      <input
                        type="checkbox"
                        className="size-4"
                        aria-label={gt`Declare ${{ kind: declarationLabel(declaration) }}`}
                        checked={draft.declarations.includes(declaration)}
                        disabled={step === "uploading"}
                        onChange={(event) =>
                          setDraft({
                            ...draft,
                            declarations: event.target.checked
                              ? [...draft.declarations, declaration]
                              : draft.declarations.filter((value) => value !== declaration),
                          })
                        }
                      />
                      <span>{declarationLabel(declaration)}</span>
                    </label>
                  ))}
                  {declarationsBlocked ? (
                    <p role="alert" className="text-xs text-warning">
                      <T>
                        This CLI has no declaration parameters. Declare this in Douyin first;
                        automatic publishing is blocked.
                      </T>
                    </p>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      <T>Leave these unchecked only when none apply.</T>
                    </p>
                  )}
                </fieldset>
                <label className="flex items-start gap-2 text-xs">
                  <input
                    type="checkbox"
                    className="size-4"
                    aria-label={gt`Confirm content rights`}
                    checked={draft.rightsConfirmed}
                    disabled={step === "uploading"}
                    onChange={(event) =>
                      setDraft({ ...draft, rightsConfirmed: event.target.checked })
                    }
                  />
                  <span>
                    <T>
                      I own this content or have permission, including portrait and music rights.
                    </T>
                  </span>
                </label>
                <label className="flex items-start gap-2 text-xs">
                  <input
                    type="checkbox"
                    className="size-4"
                    aria-label={gt`Accept platform rules`}
                    checked={draft.complianceAccepted}
                    disabled={step === "uploading"}
                    onChange={(event) =>
                      setDraft({ ...draft, complianceAccepted: event.target.checked })
                    }
                  />
                  <span>
                    <T>I will follow Douyin's community and advertising rules.</T>
                  </span>
                </label>
              </div>
            ) : null}

            {step === "confirm" && uploaded ? (
              <dl className="space-y-2 text-xs" aria-label={gt`Publish confirmation`}>
                <div className="flex gap-2">
                  <dt className="w-28 shrink-0 text-muted-foreground">
                    <T>Account</T>
                  </dt>
                  <dd>{status?.accountId ?? gt`Unknown`}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="w-28 shrink-0 text-muted-foreground">
                    <T>Video</T>
                  </dt>
                  <dd className="min-w-0 break-all">{draft.videoPath}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="w-28 shrink-0 text-muted-foreground">
                    <T>Cover</T>
                  </dt>
                  <dd className="min-w-0 break-all">{draft.coverPath ?? gt`None`}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="w-28 shrink-0 text-muted-foreground">
                    <T>Title</T>
                  </dt>
                  <dd>{draft.title}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="w-28 shrink-0 text-muted-foreground">
                    <T>Description</T>
                  </dt>
                  <dd>{draft.description || gt`None`}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="w-28 shrink-0 text-muted-foreground">
                    <T>Topics</T>
                  </dt>
                  <dd>{topicsText || gt`None`}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="w-28 shrink-0 text-muted-foreground">
                    <T>Visibility</T>
                  </dt>
                  <dd>{draft.visibility}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="w-28 shrink-0 text-muted-foreground">
                    <T>Declarations</T>
                  </dt>
                  <dd>{gt`None selected`}</dd>
                </div>
                <div className="flex gap-2">
                  <dt className="w-28 shrink-0 text-muted-foreground">
                    <T>Upload ID</T>
                  </dt>
                  <dd className="min-w-0 break-all">{uploaded.videoId ?? gt`Uncertain`}</dd>
                </div>
                <p className="rounded-md border border-border/70 bg-muted/30 p-2 text-muted-foreground">
                  <T>
                    The video is uploaded but not published. Publishing is a separate step and
                    cannot be undone automatically.
                  </T>
                </p>
              </dl>
            ) : null}

            {step === "done" ? (
              <div className="space-y-2 text-sm">
                <p>{publishResult}</p>
                <p className="text-xs text-muted-foreground">
                  <T>
                    If the result is uncertain, check Douyin before publishing again. T3 does not
                    retry.
                  </T>
                </p>
              </div>
            ) : null}

            {error ? (
              <p role="alert" className="mt-2 text-xs text-destructive">
                {error}
              </p>
            ) : null}
          </WizardPanel>
          <WizardFooter>
            {step === "draft" ? (
              <>
                <Button size="sm" variant="ghost-muted" onClick={() => setDialogOpen(false)}>
                  <T>Cancel</T>
                </Button>
                <Button size="sm" disabled={!canUpload} onClick={() => void upload()}>
                  <T>Upload video</T>
                </Button>
              </>
            ) : step === "uploading" ? (
              <Button size="sm" disabled>
                <T>Uploading…</T>
              </Button>
            ) : step === "confirm" ? (
              <>
                <Button size="sm" variant="ghost-muted" onClick={() => setDialogOpen(false)}>
                  <T>Keep draft</T>
                </Button>
                <Button size="sm" onClick={() => void publish()}>
                  <T>Confirm and publish</T>
                </Button>
              </>
            ) : step === "publishing" ? (
              <Button size="sm" disabled>
                <T>Publishing…</T>
              </Button>
            ) : (
              <Button size="sm" onClick={() => setDialogOpen(false)}>
                <T>Close</T>
              </Button>
            )}
          </WizardFooter>
        </WizardPopup>
      </Dialog>
    </section>
  );
}
