import { useState, type ReactNode } from "react";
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
 * One query cache per signed-in user (RD-18). When Clerk's user changes (sign
 * out, a straight switch to another account, another tab), a brand-new client
 * is made during render, before anything below reads it, and the tree under it
 * remounts. Nothing of the previous user's (cached data, screens on show, or a
 * save still in flight) can reach the next one. While Clerk reloads (userId
 * undefined) the current cache is kept.
 */
export function UserQueryProvider({ children }: { children: ReactNode }) {
  const { userId } = useAuth();
  const [scope, setScope] = useState<Scope>(() => ({
    owner: userId,
    client: makeQueryClient(),
    generation: 0,
  }));

  let current = scope;
  if (userId !== undefined && userId !== scope.owner) {
    current =
      scope.owner === undefined
        ? // First time Clerk knows who this is: the cache is still empty, keep it.
          { ...scope, owner: userId }
        : { owner: userId, client: makeQueryClient(), generation: scope.generation + 1 };
    // Adjusting state during render (React's "store info from previous renders"
    // pattern): React re-renders right away, before any child renders.
    setScope(current);
  }

  return (
    <QueryClientProvider client={current.client}>
      <ScopeBoundary key={current.generation}>{children}</ScopeBoundary>
    </QueryClientProvider>
  );
}

/** Keyed by generation so every screen remounts against the new client. */
function ScopeBoundary({ children }: { children: ReactNode }) {
  return <>{children}</>;
}
