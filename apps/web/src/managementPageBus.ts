export type ManagementPageKind = "experts" | "skills" | "connectors";

type Listener = (kind: ManagementPageKind) => void;

const listeners = new Set<Listener>();

/** Opens a management page from chrome outside the composer. */
export function openManagementPage(kind: ManagementPageKind): void {
  for (const listener of listeners) listener(kind);
}

export function subscribeManagementPage(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
