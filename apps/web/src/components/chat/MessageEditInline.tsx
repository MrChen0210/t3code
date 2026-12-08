import { useState } from "react";
import { PaperclipIcon } from "lucide-react";
import { T, useGT } from "gt-react";
import type { ChatMessage } from "../../types";
import { resolveUserMessageContext } from "~/lib/composerContextRecords";
import { Button } from "../ui/button";

export function MessageEditInline(props: {
  readonly message: ChatMessage;
  readonly submitting: boolean;
  readonly error: string | null;
  readonly onCancel: () => void;
  readonly onSubmit: (text: string) => Promise<{ readonly ok: boolean; readonly error?: string }>;
}) {
  const gt = useGT();
  const [text, setText] = useState(props.message.text);
  const resolvedContext = resolveUserMessageContext(props.message);
  const attachments = props.message.attachments ?? [];
  const contextLabels = resolvedContext.records.map((record) => ({
    id: record.contextId,
    label: (record as { readonly label?: string }).label ?? record.kind,
  }));
  const canSubmit = text.trim().length > 0 || attachments.length > 0;

  return (
    <div className="w-full rounded-2xl border border-border/80 bg-background p-3 text-foreground shadow-sm">
      <div className="mb-2 text-xs font-medium text-muted-foreground">
        <T>编辑消息</T>
      </div>
      <textarea
        autoFocus
        value={text}
        disabled={props.submitting}
        rows={Math.min(10, Math.max(3, text.split(/\r?\n/).length + 1))}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && !props.submitting) props.onCancel();
          if (
            (event.metaKey || event.ctrlKey) &&
            event.key === "Enter" &&
            canSubmit &&
            !props.submitting
          ) {
            event.preventDefault();
            void props.onSubmit(text);
          }
        }}
        className="min-h-20 w-full resize-y rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        aria-label={gt`编辑消息内容`}
      />
      {attachments.length > 0 ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <PaperclipIcon className="size-3.5" />
          {attachments.map((attachment) => (
            <span
              key={attachment.id}
              className="rounded-full border border-border/70 bg-muted px-2 py-0.5"
            >
              {attachment.name}
            </span>
          ))}
          <span>
            <T>（附件将在编辑后保留，当前版本锁定，不能在此处替换或删除）</T>
          </span>
        </div>
      ) : null}
      {contextLabels.length > 0 ? (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <span>
            <T>上下文引用：</T>
          </span>
          {contextLabels.map((entry) => (
            <span
              key={entry.id}
              className="rounded-full border border-border/70 bg-muted px-2 py-0.5"
            >
              {entry.label}
            </span>
          ))}
          <span>
            <T>（编辑后保留，当前版本锁定）</T>
          </span>
        </div>
      ) : null}
      <p className="mt-2 text-xs text-muted-foreground">
        <T>编辑后将从此处重新开始对话，产物也将回退至此信息前版本。</T>
      </p>
      {props.error ? <p className="mt-2 text-xs text-destructive">{props.error}</p> : null}
      <div className="mt-3 flex items-center justify-end gap-2">
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={props.submitting}
          onClick={props.onCancel}
        >
          <T>取消</T>
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={props.submitting || !canSubmit}
          onClick={() => void props.onSubmit(text)}
        >
          {props.submitting ? <T>发送中…</T> : <T>发送</T>}
        </Button>
      </div>
    </div>
  );
}
