import { createFileRoute, redirect } from "@tanstack/react-router";

// The old new-thread landing route was removed with the prompt-link feature.
// Old links land on the normal home page instead of injecting a prompt or creating a task.
export const Route = createFileRoute("/_chat/new")({
  beforeLoad: () => {
    throw redirect({ to: "/", replace: true });
  },
});
