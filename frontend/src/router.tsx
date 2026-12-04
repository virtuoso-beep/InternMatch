import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";

export const getRouter = () => {
  const queryClient = new QueryClient();

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    // Hovering a link loads that page's code first, so clicking it opens at once.
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
  });

  return router;
};
