import { createFileRoute } from "@tanstack/react-router";

// The prompt-link landing route was removed with the prompt-link feature.
// Keep the route as a safe no-op so old links do not crash the router.
function NewThreadLinkRoute() {
  return null;
}

export const Route = createFileRoute("/_chat/new")({
  component: NewThreadLinkRoute,
});
