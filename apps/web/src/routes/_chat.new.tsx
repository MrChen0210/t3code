import { createFileRoute } from "@tanstack/react-router";

// The old new-thread landing route was removed.
// Keep the route as a safe no-op so old links do not crash the router.
function SafeNewChatRoute() {
  return null;
}

export const Route = createFileRoute("/_chat/new")({
  component: SafeNewChatRoute,
});
