import type { Expert, ExpertSelection, ExpertTeam } from "@t3tools/contracts";
import { XIcon } from "lucide-react";
import { useGT } from "gt-react";

export function ComposerExpertChip({
  selection,
  experts,
  teams,
  onRemove,
}: {
  readonly selection: ExpertSelection;
  readonly experts: ReadonlyArray<Expert>;
  readonly teams: ReadonlyArray<ExpertTeam>;
  readonly onRemove: () => void;
}) {
  const gt = useGT();
  const expert = selection.expertId
    ? experts.find((candidate) => candidate.id === selection.expertId)
    : undefined;
  const team = selection.teamId
    ? teams.find((candidate) => candidate.id === selection.teamId)
    : undefined;
  if (!expert && !team) return null;
  const name = expert?.name ?? team?.name ?? "";
  const initials = expert?.initials ?? team?.name.slice(0, 2).toUpperCase() ?? "";
  const teamSummary = team ? `${team.memberIds.length} 位成员` : null;

  return (
    <div className="mb-2 flex flex-wrap items-center gap-1.5" data-slot="composer-expert-chip">
      <span className="inline-flex min-w-0 items-center gap-1.5 rounded-full border border-border/70 bg-muted/50 py-0.5 pe-1 ps-1.5 text-xs text-secondary-label">
        <span className="flex size-4 shrink-0 items-center justify-center rounded-full bg-background text-3xs font-semibold">
          {initials}
        </span>
        <span className="max-w-48 truncate">{name}</span>
        {teamSummary ? <span className="text-muted-foreground">· {teamSummary}</span> : null}
        <button
          type="button"
          className="ms-0.5 flex size-4 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-background hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          aria-label={gt`移除专家选择`}
          onClick={onRemove}
        >
          <XIcon className="size-3" />
        </button>
      </span>
    </div>
  );
}
