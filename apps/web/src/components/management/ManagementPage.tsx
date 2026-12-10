/* oxlint-disable t3code/no-untranslated-copy -- local Chinese management page copy */
import type {
  EnvironmentId,
  ProjectId,
  ServerProviderSkill,
  ThreadId,
  ThreadToolOverrides,
} from "@t3tools/contracts";
import { BlocksIcon, BotIcon, Link2Icon, UsersIcon, Wand2Icon, XIcon } from "lucide-react";
import { memo, useState, type ReactNode } from "react";

import { Button } from "../ui/button";
import { Dialog, DialogDescription, DialogPopup, DialogTitle } from "../ui/dialog";
import type { useExpertSelection } from "../chat/useExpertSelection";
import { ComposerSkillsPage } from "../chat/ComposerSkillsPage";
import { ConnectorsLibraryPage } from "./ConnectorsLibraryPage";
import { ExpertsLibraryPage } from "./ExpertsLibraryPage";
import { SkillsLibraryPage } from "./SkillsLibraryPage";

export type ManagementTab = "experts" | "skills" | "connectors" | "agentSkills";

const MemoExpertsLibraryPage = memo(ExpertsLibraryPage);
const MemoSkillsLibraryPage = memo(SkillsLibraryPage);
const MemoConnectorsLibraryPage = memo(ConnectorsLibraryPage);
const MemoComposerSkillsPage = memo(ComposerSkillsPage);

interface ManagementTabOption {
  readonly id: ManagementTab;
  readonly label: string;
  readonly icon: typeof BotIcon;
}

const TABS: ReadonlyArray<ManagementTabOption> = [
  { id: "experts", label: "专家", icon: BotIcon },
  { id: "skills", label: "技能", icon: Wand2Icon },
  { id: "connectors", label: "连接器", icon: Link2Icon },
  { id: "agentSkills", label: "管理技能", icon: UsersIcon },
];

export interface ManagementPageProps {
  readonly open: boolean;
  readonly initialTab: ManagementTab;
  readonly onOpenChange: (open: boolean) => void;
  readonly environmentId: EnvironmentId;
  readonly projectId: ProjectId | null;
  readonly threadId: ThreadId | null;
  readonly threadOverrides: ThreadToolOverrides | undefined;
  readonly onSetThreadToolOverrides: ((next: ThreadToolOverrides) => Promise<boolean>) | undefined;
  readonly draftMode?: boolean | undefined;
  readonly expertState: ReturnType<typeof useExpertSelection>;
  readonly onApplyRecommendations?:
    | ((selection: import("@t3tools/contracts").ExpertSelection) => Promise<string | null>)
    | undefined;
  readonly availableSkillNames?: ReadonlyArray<string> | undefined;
  readonly disabledSkillNames?: ReadonlyArray<string> | undefined;
  readonly availableConnectorNames?: ReadonlyArray<string> | undefined;
  readonly skills: ReadonlyArray<ServerProviderSkill>;
  readonly pickFolder?: (() => Promise<string | null>) | undefined;
  readonly pickSkillArchive?: (() => Promise<string | null>) | undefined;
  readonly onSkillsChanged?: (() => void) | undefined;
  readonly recommendedConnectorIds: ReadonlyArray<string>;
}

export function ManagementPage({
  open,
  initialTab,
  onOpenChange,
  environmentId,
  projectId,
  threadId,
  threadOverrides,
  onSetThreadToolOverrides,
  draftMode = false,
  expertState,
  onApplyRecommendations,
  availableSkillNames,
  disabledSkillNames,
  availableConnectorNames,
  skills,
  pickFolder,
  pickSkillArchive,
  onSkillsChanged,
  recommendedConnectorIds,
}: ManagementPageProps) {
  const [tab, setTab] = useState<ManagementTab>(initialTab);
  const [visitedTabs, setVisitedTabs] = useState<ReadonlySet<ManagementTab>>(
    () => new Set([initialTab]),
  );

  const activateTab = (next: ManagementTab) => {
    setVisitedTabs((current) => {
      if (current.has(next)) return current;
      const updated = new Set(current);
      updated.add(next);
      return updated;
    });
    setTab(next);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup
        showCloseButton={false}
        className="h-[min(58rem,94vh)] w-[min(88rem,calc(100vw-1.5rem))] max-w-none overflow-hidden"
      >
        <div className="flex min-h-0 flex-1 flex-col bg-background">
          <header className="relative flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b border-border/70 px-4 py-3 sm:px-5">
            <div className="pointer-events-none absolute inset-x-0 top-0 h-20 bg-linear-to-br from-primary/6 via-transparent to-transparent" />
            <div className="relative flex min-w-0 items-center gap-2.5">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-linear-to-br from-primary/15 to-primary/5 text-primary ring-1 ring-primary/12 ring-inset">
                <BlocksIcon className="size-4" />
              </span>
              <DialogTitle className="sr-only">专家 · 技能 · 连接器</DialogTitle>
              <DialogDescription className="sr-only">
                管理研伴中的专家、技能与连接器
              </DialogDescription>
              <div className="min-w-0">
                <span aria-hidden="true" className="block truncate text-sm font-semibold leading-5">
                  专家 · 技能 · 连接器
                </span>
                <span
                  aria-hidden="true"
                  className="mt-0.5 hidden truncate text-2xs text-muted-foreground sm:block"
                >
                  管理研伴中的专家、技能与连接器
                </span>
              </div>
            </div>
            <div
              role="tablist"
              aria-label="专家技能连接器"
              className="relative order-last flex w-full items-center gap-0.5 rounded-lg bg-muted/70 p-0.5 sm:order-none sm:ml-2 sm:w-auto"
            >
              {TABS.map(({ id, label, icon: Icon }) => {
                const active = tab === id;
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    className={`flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-medium transition-colors sm:flex-none ${
                      active
                        ? "bg-background text-foreground shadow-xs ring-1 ring-border/60 ring-inset"
                        : "text-muted-foreground hover:text-foreground"
                    }`}
                    onClick={() => activateTab(id)}
                  >
                    <Icon className="size-3.5" />
                    {label}
                  </button>
                );
              })}
            </div>
            <div className="relative ml-auto flex items-center">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="关闭管理页面"
                onClick={() => onOpenChange(false)}
              >
                <XIcon />
              </Button>
            </div>
          </header>
          <div className="min-h-0 flex-1 overflow-hidden">
            {visitedTabs.has("experts") ? (
              <div className="h-full min-h-0" hidden={tab !== "experts"}>
                <MemoExpertsLibraryPage
                  environmentId={environmentId}
                  expertState={expertState}
                  onApplyRecommendations={onApplyRecommendations}
                  availableSkillNames={availableSkillNames}
                  disabledSkillNames={disabledSkillNames}
                  availableConnectorNames={availableConnectorNames}
                />
              </div>
            ) : null}
            {visitedTabs.has("skills") ? (
              <div className="h-full min-h-0" hidden={tab !== "skills"}>
                <MemoSkillsLibraryPage
                  environmentId={environmentId}
                  projectId={projectId}
                  threadId={threadId}
                  threadOverrides={threadOverrides}
                  onSetThreadToolOverrides={onSetThreadToolOverrides}
                  draftMode={draftMode}
                  skills={skills}
                  pickFolder={pickFolder}
                  pickSkillArchive={pickSkillArchive}
                  onSkillsChanged={onSkillsChanged}
                  onManageAgentSkills={() => activateTab("agentSkills")}
                />
              </div>
            ) : null}
            {visitedTabs.has("connectors") ? (
              <div className="h-full min-h-0" hidden={tab !== "connectors"}>
                <MemoConnectorsLibraryPage
                  environmentId={environmentId}
                  threadId={threadId}
                  threadOverrides={threadOverrides}
                  onSetThreadToolOverrides={onSetThreadToolOverrides}
                  draftMode={draftMode}
                  recommendedConnectorIds={recommendedConnectorIds}
                />
              </div>
            ) : null}
            {visitedTabs.has("agentSkills") ? (
              <div className="h-full min-h-0" hidden={tab !== "agentSkills"}>
                <MemoComposerSkillsPage
                  open
                  onOpenChange={() => undefined}
                  environmentId={environmentId}
                  projectId={projectId}
                  threadId={threadId}
                  threadOverrides={threadOverrides}
                  onSetThreadToolOverrides={onSetThreadToolOverrides}
                  draftMode={draftMode}
                  skills={skills}
                  pickFolder={pickFolder}
                  pickSkillArchive={pickSkillArchive}
                  onSkillsChanged={onSkillsChanged}
                  embedded
                />
              </div>
            ) : null}
          </div>
        </div>
      </DialogPopup>
    </Dialog>
  );
}

export function ManagementSectionHeader({
  title,
  description,
  actions,
}: {
  readonly title: string;
  readonly description?: string;
  readonly actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
        {description === undefined ? null : (
          <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>
        )}
      </div>
      {actions === undefined ? null : (
        <div className="flex flex-wrap items-center gap-2">{actions}</div>
      )}
    </div>
  );
}
