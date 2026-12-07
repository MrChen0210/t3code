/* oxlint-disable t3code/no-untranslated-copy -- local Chinese chrome copy */
import { BlocksIcon, BotIcon, ChevronDownIcon, Link2Icon, Wand2Icon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { openManagementPage, type ManagementPageKind } from "../../managementPageBus";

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
    <div className="relative mt-1 shrink-0" ref={rootRef}>
      <button
        type="button"
        aria-label="专家·技能·连接器"
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex h-8 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-sm font-medium text-sidebar-foreground hover:bg-sidebar-row-hover focus-visible:bg-sidebar-row-hover focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring/70"
        onClick={() => setOpen((value) => !value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") setOpen(false);
        }}
      >
        <BlocksIcon className="size-4 shrink-0 text-(--sidebar-icon-color)" />
        <span className="min-w-0 flex-1 truncate">专家·技能·连接器</span>
        <ChevronDownIcon
          className={
            open
              ? "size-3.5 shrink-0 rotate-180 text-muted-foreground transition-transform"
              : "size-3.5 shrink-0 text-muted-foreground transition-transform"
          }
        />
      </button>
      {open ? (
        <div
          role="menu"
          aria-label="专家·技能·连接器"
          className="absolute top-full left-0 z-50 mt-1 w-full min-w-40 rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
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
