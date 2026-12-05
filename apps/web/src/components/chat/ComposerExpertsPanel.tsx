import type { Expert, ExpertSelection, ExpertTeam } from "@t3tools/contracts";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { T, useGT } from "gt-react";

import {
  MenuCheckboxItem,
  MenuItem,
  MenuSearchInput,
  MenuSeparator,
  MenuSubPopup,
} from "../ui/menu";
import type { useExpertSelection } from "./useExpertSelection";

type ExpertPanelItem =
  | { readonly kind: "expert"; readonly expert: Expert }
  | { readonly kind: "team"; readonly team: ExpertTeam };

function itemName(item: ExpertPanelItem): string {
  return item.kind === "expert" ? item.expert.name : item.team.name;
}

function itemDescription(item: ExpertPanelItem): string {
  return item.kind === "expert" ? item.expert.description : item.team.description;
}

function itemInitials(item: ExpertPanelItem): string {
  return item.kind === "expert" ? item.expert.initials : item.team.name.slice(0, 2).toUpperCase();
}

function itemMeta(item: ExpertPanelItem, expertsById: ReadonlyMap<string, Expert>): string {
  if (item.kind === "expert") {
    return [item.expert.category, ...item.expert.tags].filter(Boolean).join(" · ");
  }
  const members = item.team.memberIds.flatMap((id) => {
    const expert = expertsById.get(id);
    return expert ? [expert.name] : [];
  });
  return members.length === 0 ? "专家团" : `${members.length} 位成员：${members.join("、")}`;
}

function itemMatches(
  item: ExpertPanelItem,
  query: string,
  expertsById: ReadonlyMap<string, Expert>,
): boolean {
  if (query.length === 0) return true;
  const haystack =
    item.kind === "expert"
      ? [item.expert.name, item.expert.description, item.expert.category, ...item.expert.tags].join(
          " ",
        )
      : [
          item.team.name,
          item.team.description,
          ...item.team.memberIds.flatMap((id) => {
            const expert = expertsById.get(id);
            return expert ? [expert.name] : [];
          }),
        ].join(" ");
  return haystack.toLowerCase().includes(query);
}

function sameSelection(selection: ExpertSelection | null, item: ExpertPanelItem): boolean {
  return item.kind === "expert"
    ? selection?.expertId === item.expert.id
    : selection?.teamId === item.team.id;
}

export function ComposerExpertsPanel({
  environmentId: _environmentId,
  taskId: _taskId,
  expertState,
  unsupportedProvider,
  conflictMessage,
  onClose,
  onOpenPage,
}: {
  readonly environmentId: string;
  readonly taskId: string | null;
  readonly expertState: ReturnType<typeof useExpertSelection>;
  readonly unsupportedProvider: string | null;
  readonly conflictMessage: string | null;
  readonly onClose: () => void;
  readonly onOpenPage: () => void;
}) {
  const gt = useGT();
  const [query, setQuery] = useState("");
  const [actionError, setActionError] = useState<string | null>(null);
  const { catalog, selection, loading, error, refresh, select } = expertState;
  const experts = catalog?.experts ?? [];
  const teams = catalog?.teams ?? [];
  const expertsById = new Map(experts.map((expert) => [expert.id, expert]));
  const allItems: ReadonlyArray<ExpertPanelItem> = [
    ...experts.map((expert) => ({ kind: "expert" as const, expert })),
    ...teams.map((team) => ({ kind: "team" as const, team })),
  ];
  const recentItems = (catalog?.recent ?? []).flatMap((entry) => {
    const item =
      entry.kind === "expert"
        ? experts.find((expert) => expert.id === entry.id)
        : teams.find((team) => team.id === entry.id);
    if (!item) return [];
    return [
      entry.kind === "expert"
        ? ({ kind: "expert" as const, expert: item as Expert } satisfies ExpertPanelItem)
        : ({ kind: "team" as const, team: item as ExpertTeam } satisfies ExpertPanelItem),
    ];
  });
  const uniqueRecent = recentItems.filter(
    (item, index) =>
      recentItems.findIndex(
        (candidate) => itemName(candidate) === itemName(item) && candidate.kind === item.kind,
      ) === index,
  );
  const normalizedQuery = query.trim().toLowerCase();
  const filtered = allItems.filter((item) => itemMatches(item, normalizedQuery, expertsById));
  const visibleItems =
    normalizedQuery.length > 0 ? filtered : uniqueRecent.length === 0 ? allItems : uniqueRecent;

  const choose = async (item: ExpertPanelItem) => {
    setActionError(null);
    const next = item.kind === "expert" ? { expertId: item.expert.id } : { teamId: item.team.id };
    const ok = await select(next);
    if (!ok) {
      setActionError(gt`保存专家选择失败，请重试`);
      return;
    }
    onClose();
  };

  return (
    <MenuSubPopup className="w-80 max-w-[calc(100vw-2rem)]">
      <MenuSearchInput
        placeholder={gt`搜索专家`}
        value={query}
        onChange={(event) => setQuery(event.target.value)}
      />
      {unsupportedProvider !== null ? (
        <div className="mx-2 mb-1 rounded-md border border-warning/30 bg-warning/10 px-2 py-1.5 text-xs text-warning">
          <T>当前提供方暂不支持专家指令注入</T>
        </div>
      ) : null}
      {conflictMessage !== null ? (
        <div className="mx-2 mb-1 rounded-md bg-destructive/10 px-2 py-1.5 text-xs text-destructive-foreground">
          {conflictMessage}
        </div>
      ) : null}
      {loading && catalog === null ? (
        <div className="px-2 py-3 text-xs text-muted-foreground">
          <T>正在加载专家…</T>
        </div>
      ) : error !== null ? (
        <div className="px-2 py-3 text-xs text-muted-foreground">
          <div className="mb-2">{error}</div>
          <button type="button" className="text-foreground underline" onClick={refresh}>
            <T>重试</T>
          </button>
        </div>
      ) : visibleItems.length === 0 ? (
        <div className="px-2 py-3 text-xs text-muted-foreground">
          {normalizedQuery.length > 0 ? <T>没有匹配的专家</T> : <T>暂无专家</T>}
        </div>
      ) : (
        <div className="max-h-80 overflow-y-auto">
          {visibleItems.map((item) => {
            const checked = sameSelection(selection, item);
            return (
              <MenuCheckboxItem
                key={`${item.kind}:${item.kind === "expert" ? item.expert.id : item.team.id}`}
                checked={checked}
                onClick={() => void choose(item)}
                className="items-start"
              >
                <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-3xs font-semibold text-muted-foreground">
                  {itemInitials(item)}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{itemName(item)}</span>
                  <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                    {itemDescription(item)}
                  </span>
                  <span className="mt-0.5 block truncate text-2xs text-muted-foreground/80">
                    {itemMeta(item, expertsById)}
                  </span>
                </span>
              </MenuCheckboxItem>
            );
          })}
        </div>
      )}
      {actionError !== null ? (
        <div className="px-2 pb-1 text-xs text-destructive-foreground">{actionError}</div>
      ) : null}
      <MenuSeparator />
      <MenuItem onSelect={() => onOpenPage()}>
        <PlusIcon />
        <T>召唤更多专家</T>
      </MenuItem>
    </MenuSubPopup>
  );
}
