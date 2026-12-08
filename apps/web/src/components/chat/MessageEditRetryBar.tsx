import { AlertTriangleIcon } from "lucide-react";
import { T } from "gt-react";
import { Button } from "../ui/button";
import type { MessageEditRetryDraft } from "./useMessageRewrite";

export function MessageEditRetryBar(props: {
  readonly draft: MessageEditRetryDraft;
  readonly submitting: boolean;
  readonly onRetry: () => void;
  readonly onCancel: () => void;
}) {
  return (
    <div className="mx-3 mb-2 rounded-lg border border-warning/40 bg-warning-surface px-3 py-2 text-sm text-foreground">
      <div className="flex items-start gap-2">
        <AlertTriangleIcon className="mt-0.5 size-4 shrink-0 text-warning" />
        <div className="min-w-0 flex-1">
          <p className="font-medium">
            <T>编辑已回退，但新消息发送失败</T>
          </p>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">{props.draft.text}</p>
          <p className="mt-0.5 text-xs text-destructive">{props.draft.error}</p>
        </div>
        <div className="flex shrink-0 gap-1">
          <Button size="xs" variant="outline" disabled={props.submitting} onClick={props.onCancel}>
            <T>取消</T>
          </Button>
          <Button size="xs" disabled={props.submitting} onClick={props.onRetry}>
            {props.submitting ? <T>重试中…</T> : <T>重试发送</T>}
          </Button>
        </div>
      </div>
    </div>
  );
}
