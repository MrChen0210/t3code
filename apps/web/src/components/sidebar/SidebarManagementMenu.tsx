/* oxlint-disable t3code/no-untranslated-copy -- local Chinese chrome copy */
import { BlocksIcon, BotIcon, ChevronDownIcon, Link2Icon, Wand2Icon } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { openManagementPage, type ManagementPageKind } from "../../managementPageBus";

const OPTIONS: ReadonlyArray<{
  readonly kind: ManagementPageKind;
  readonly label: string;
  readonly icon: typeof BotIcon;
}> = [
  { kind: "experts", label: "专家", icon: BotIcon },
  { kind: "skills", label: "技能", icon: Wand2Icon },
  { kind: "connectors", label: "连接器", icon: Link2Icon },
];

const CLOSE_DELAY_MS = 140;
const MENU_WIDTH_PX = 176;

export function SidebarManagementMenu() {
  const [open, setOpen] = useState(false);
  const [openLeft, setOpenLeft] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const suppressFocusOpenRef = useRef(false);

  const cancelClose = () => {
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const show = () => {
    cancelClose();
    if (typeof window !== "undefined") {
      const rect = rootRef.current?.getBoundingClientRect();
      if (rect !== undefined) {
        setOpenLeft(rect.right + 8 + MENU_WIDTH_PX > window.innerWidth);
      }
    }
    setOpen(true);
  };

  const scheduleClose = () => {
    cancelClose();
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      setOpen(false);
    }, CLOSE_DELAY_MS);
  };

  const hideNow = (refocus = false) => {
    cancelClose();
    setOpen(false);
    if (refocus) {
      suppressFocusOpenRef.current = true;
      triggerRef.current?.focus();
      requestAnimationFrame(() => {
        suppressFocusOpenRef.current = false;
      });
    }
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the hover-close timer when the row unmounts.
  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) clearTimeout(closeTimerRef.current);
    };
  }, []);

  // Dismiss when the pointer presses anywhere outside the row or its flyout.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- outside-click dismissal is a user interaction.
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current?.contains(event.target as Node)) return;
      if (closeTimerRef.current !== null) clearTimeout(closeTimerRef.current);
      setOpen(false);
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  }, [open]);

  const focusFirstItem = () => {
    requestAnimationFrame(() => {
      rootRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    });
  };

  const onTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "Escape") {
      hideNow();
      return;
    }
    if (event.key === "Enter" || event.key === " " || event.key === "ArrowDown") {
      event.preventDefault();
      show();
      focusFirstItem();
    }
  };

  const onMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      hideNow(true);
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const items = Array.from(
      rootRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [],
    );
    if (items.length === 0) return;
    const index = items.indexOf(document.activeElement as HTMLElement);
    const next =
      event.key === "ArrowDown"
        ? items[(index + 1 + items.length) % items.length]
        : items[(index - 1 + items.length) % items.length];
    next?.focus();
  };

  return (
    <div
      className="relative mt-1 shrink-0"
      ref={rootRef}
      onPointerEnter={cancelClose}
      onPointerLeave={scheduleClose}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-label="专家·技能·连接器"
        aria-haspopup="menu"
        aria-expanded={open}
        data-open={open ? "true" : "false"}
        className="flex h-8 w-full min-w-0 items-center gap-2 rounded-md px-2 text-left text-sm font-medium text-sidebar-foreground transition-colors duration-150 hover:bg-sidebar-row-hover hover:ring-1 hover:ring-inset hover:ring-sidebar-border/60 focus-visible:bg-sidebar-row-hover focus-visible:outline-hidden focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring/70 data-[open=true]:bg-sidebar-row-hover data-[open=true]:ring-1 data-[open=true]:ring-inset data-[open=true]:ring-sidebar-border/60"
        onPointerEnter={show}
        onPointerLeave={scheduleClose}
        onFocus={() => {
          if (!suppressFocusOpenRef.current) show();
        }}
        onBlur={(event) => {
          if (!rootRef.current?.contains(event.relatedTarget as Node)) scheduleClose();
        }}
        onClick={show}
        onKeyDown={onTriggerKeyDown}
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
          className={`absolute top-0 z-50 w-44 max-w-[calc(100vw-1rem)] rounded-lg border border-border/70 bg-popover p-1 text-popover-foreground shadow-lg ring-1 ring-black/5 dark:ring-white/10 ${
            openLeft ? "right-full mr-2" : "left-full ml-2"
          }`}
          onPointerEnter={cancelClose}
          onPointerLeave={scheduleClose}
          onKeyDown={onMenuKeyDown}
        >
          {OPTIONS.map(({ kind, label, icon: Icon }) => (
            <button
              key={kind}
              type="button"
              role="menuitem"
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs outline-hidden transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-hidden"
              onClick={() => {
                hideNow();
                openManagementPage(kind);
              }}
            >
              <Icon className="size-3.5 shrink-0" />
              {label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}
