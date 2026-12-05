/* oxlint-disable t3code/no-untranslated-copy -- local Chinese chrome copy */
import { BotIcon, Link2Icon, Wand2Icon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { openManagementPage, type ManagementPageKind } from "../../managementPageBus";
import { Button } from "../ui/button";

const OPTIONS: ReadonlyArray<{
  kind: ManagementPageKind;
  label: string;
  icon: typeof BotIcon;
}> = [
  { kind: "experts", label: "专家", icon: BotIcon },
  { kind: "skills", label: "技能", icon: Wand2Icon },
  { kind: "connectors", label: "连接器", icon: Link2Icon },
];

export function SidebarManagementMenu() {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- outside-click dismissal is a user interaction.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  }, [open]);

  return (
    <div className="relative shrink-0" ref={rootRef}>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label="专家·技能·连接器"
        aria-haspopup="menu"
        aria-expanded={open}
        className="[-webkit-app-region:no-drag]"
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") setOpen(false);
        }}
      >
        <BotIcon className="size-3.5" />
      </Button>
      {open ? (
        <div
          role="menu"
          aria-label="专家·技能·连接器"
          className="absolute top-full left-0 z-50 mt-1 w-36 rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
          onKeyDown={(event) => {
            if (event.key === "Escape") setOpen(false);
          }}
        >
          <div className="px-2 py-1 text-2xs text-muted-foreground">专家 · 技能 · 连接器</div>
          {OPTIONS.map(({ kind, label, icon: Icon }) => (
            <button
              key={kind}
              type="button"
              role="menuitem"
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs outline-hidden hover:bg-accent focus-visible:bg-accent"
              onClick={() => {
                setOpen(false);
                openManagementPage(kind);
              }}
            >
              <Icon className="size-3.5" />
              {label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
