import { T } from "gt-react";
import type { MessageRewindDialogState } from "./useMessageRewrite";
import {
  AlertDialog,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";

export function MessageRewindDialog(props: {
  readonly state: MessageRewindDialogState;
  readonly submitting: boolean;
  readonly onCancel: () => void;
  readonly onChoose: (choice: "keep" | "restore") => void;
}) {
  const preview = props.state.preview;
  const isEdit = props.state.kind === "edit";
  const canRestore = preview.fileRestore !== null;
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open) props.onCancel();
      }}
    >
      <AlertDialogPopup>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {isEdit ? <T>是否回退产物历史版本？</T> : <T>回退到这条消息之前？</T>}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {isEdit ? (
              <T>选择回退产物，将基于本条消息前的版本进行修改；不选择回退，则从最新版开始编辑。</T>
            ) : (
              <T>
                回退会移除这条消息及其后的消息和运行。目标提示词不会放回输入框，也不会自动重新生成。
              </T>
            )}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="space-y-2 text-sm">
          {!isEdit ? (
            <p className="text-xs text-muted-foreground">
              <T>将移除</T> {preview.removedMessageCount} <T>条消息、</T> {preview.removedRunCount}{" "}
              <T>个运行。</T>
            </p>
          ) : null}
          <p className="text-muted-foreground">{preview.fileSummary}</p>
          {preview.fileChanges.length > 0 ? (
            <p className="text-xs text-muted-foreground">
              <T>涉及文件：</T>
              {preview.fileChanges.join("、")}
            </p>
          ) : null}
          {preview.fileRepositories.length > 0 ? (
            <p className="text-xs text-muted-foreground">
              <T>涉及仓库：</T>
              {preview.fileRepositories.join("、")}
            </p>
          ) : null}
          {preview.fileRestore === null ? (
            <p className="text-xs text-muted-foreground">
              <T>当前没有可用的文件快照，不能回退文件或产物；文件将保持当前状态。</T>
            </p>
          ) : (
            <p className="text-xs text-muted-foreground">
              <T>文件回退方式：</T>
              {preview.fileRestore === "files" ? (
                <T>回退到快照版本</T>
              ) : (
                <T>仅恢复仍然存在的仓库快照</T>
              )}
            </p>
          )}
        </div>
        <AlertDialogFooter>
          <Button variant="outline" disabled={props.submitting} onClick={props.onCancel}>
            <T>取消</T>
          </Button>
          {isEdit ? (
            <>
              <Button
                variant="destructive-outline"
                disabled={props.submitting || !canRestore}
                onClick={() => props.onChoose("restore")}
              >
                <T>回退</T>
              </Button>
              <Button disabled={props.submitting} onClick={() => props.onChoose("keep")}>
                <T>不回退</T>
              </Button>
            </>
          ) : (
            <>
              {canRestore ? (
                <Button
                  variant="destructive-outline"
                  disabled={props.submitting}
                  onClick={() => props.onChoose("restore")}
                >
                  <T>回退对话和产物</T>
                </Button>
              ) : null}
              <Button disabled={props.submitting} onClick={() => props.onChoose("keep")}>
                <T>仅回退对话</T>
              </Button>
            </>
          )}
        </AlertDialogFooter>
      </AlertDialogPopup>
    </AlertDialog>
  );
}
