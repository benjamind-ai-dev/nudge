import { useEffect, useRef, useState, type ReactNode } from "react";
import { useAuth } from "@clerk/clerk-react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { shouldRetryQuery } from "../api/client";

function makeQueryClient(): QueryClient {
  return new QueryClient({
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
}

interface Scope {
  /** The Clerk user this cache belongs to (null = signed out, undefined = not known yet). */
  owner: string | null | undefined;
  client: QueryClient;
  generation: number;
}

/**
 * One query cache per signed-in user (RD-18). When Clerk's user changes from
 * one user to another (sign out, a straight switch, another tab), a brand-new
 * client is made during render, before anything below reads it, and the tree
 * under it remounts. Nothing of the previous user's (cached data, screens on
 * show, or a save still in flight) can reach the next one. Signing in from
 * signed out keeps the client (no remount mid sign-in) but empties it. While
 * Clerk reloads (userId undefined) the current cache is kept.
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
    if (scope.owner === null) {
      // Signing in on the kept client: drop anything cached while signed out
      // (e.g. 401s) before any screen reads it. Idempotent, so safe in render.
      scope.client.clear();
    }
    current =
      scope.owner === undefined || scope.owner === null
        ? // Nobody owned this cache: keep it, don't remount a finishing sign-in.
          { ...scope, owner: userId }
        : { owner: userId, client: makeQueryClient(), generation: scope.generation + 1 };
    // Adjusting state during render (React's "store info from previous renders"
    // pattern): React re-renders right away, before any child renders.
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
