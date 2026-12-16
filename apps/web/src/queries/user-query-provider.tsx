import { useEffect, useRef, useState, type ReactNode } from "react";
import { useAuth } from "@clerk/clerk-react";
import { MutationCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { shouldRetryQuery } from "../api/client";

/** Home's "Needs you" list (and the sidebar count): see queries/use-dashboard.ts. */
const NEEDS_YOU_KEY = ["dashboard", "needs-you"] as const;

export function makeQueryClient(): QueryClient {
  const client: QueryClient = new QueryClient({
    // Almost any saved change (starting follow-ups, a sequence, a dispute, a
    // handled row) can add or clear a "Needs you" row, and the sidebar shows its
    // count on every page: refresh it after every change rather than listing
    // each mutation by hand.
    mutationCache: new MutationCache({
      onSuccess: () => void client.invalidateQueries({ queryKey: NEEDS_YOU_KEY }),
    }),
    defaultOptions: {
      queries: {
        // Never retry 4xx (esp. 429) — backing off is the fix, not more requests.
        retry: shouldRetryQuery,
        // The shared /businesses query rides every page; default staleTime:0 +
        // refetchOnWindowFocus refetched it on every nav/focus, bursting the rate
        // limiter. A sane staleTime + no focus-refetch cuts baseline volume.
        refetchOnWindowFocus: false,
        staleTime: 30_000,
      },
    },
  });
  return client;
}

interface Scope {
  /** The Clerk user this cache belongs to (null = signed out, undefined = not known yet). */
  owner: string | null | undefined;
  client: QueryClient;
  generation: number;
}

/**
 * One query cache per signed-in user (RD-18). Whenever Clerk knows a different
 * user from the one the cache belongs to (signed out counts as one), a
 * brand-new client is made during render and the tree under it remounts.
 * Nothing from before (cached data, screens on show, a request or save still in
 * flight) can reach the next user. While Clerk reloads (userId undefined) the
 * current cache is kept.
 *
 * Lives in queries/ because it is the app's QueryClient setup.
 */
function useUserScopedQueryClient(): { client: QueryClient; generation: number } {
  const { userId } = useAuth();
  const [scope, setScope] = useState<Scope>(() => ({
    owner: userId,
    client: makeQueryClient(),
    generation: 0,
  }));

  let current = scope;
  if (userId !== undefined && userId !== scope.owner) {
    // Clerk now knows someone other than the cache's owner (the first load, a
    // sign in, a sign out or a switch): start a fresh cache and remount, before
    // any child reads it. Adjusting state during render ("store info from
    // previous renders"): React re-renders right away, before children render.
    // A remount mid sign-in is safe: clerk-js (setActive) drives the redirect
    // outside React, and a fresh <SignIn> with a session redirects onward too.
    const untouchedFirstLoad =
      scope.owner === undefined &&
      scope.client.getQueryCache().getAll().length === 0 &&
      scope.client.getMutationCache().getAll().length === 0;
    current = untouchedFirstLoad
      ? // Clerk's first answer on a page load: nothing was cached or sent while
        // it loaded, so there is nothing to replace. Don't mount the app twice.
        { ...scope, owner: userId }
      : { owner: userId, client: makeQueryClient(), generation: scope.generation + 1 };
    setScope(current);
  }

  // Clean up only on a real replacement, never on unmount (StrictMode's dev
  // double-mount would otherwise cancel the app's first requests).
  const { client } = current;
  const previousClient = useRef(client);
  useEffect(() => {
    const previous = previousClient.current;
    previousClient.current = client;
    if (previous !== client) {
      // Replaced: stop its requests (a retry would carry the next user's token)
      // and drop the previous user's data from memory.
      void previous.cancelQueries();
      previous.clear();
    }
  }, [client]);

  return { client, generation: current.generation };
}

export function UserQueryProvider({ children }: { children: ReactNode }) {
  const { client, generation } = useUserScopedQueryClient();
  return (
    <QueryClientProvider client={client}>
      <ScopeBoundary key={generation}>{children}</ScopeBoundary>
    </QueryClientProvider>
  );
}

/** Keyed by generation so every screen remounts against the new client. */
function ScopeBoundary({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
