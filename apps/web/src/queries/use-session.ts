import { useEffect, useRef } from "react";
import { useAuth } from "@clerk/clerk-react";
import { useQueryClient } from "@tanstack/react-query";

/**
 * Sign-out safety (RD-18): whenever the signed-in user stops being the one the
 * cache was filled for (sign out from the menu, another tab, expiry, or a
 * straight switch to another account), drop every cached server response so
 * the next person never sees the previous account's data. Mount once, at the
 * app root.
 */
export function useClearCacheWhenUserChanges(): void {
  const { userId } = useAuth();
  const queryClient = useQueryClient();
  // The user the cache belongs to; null until someone has been signed in.
  const cacheOwner = useRef<string | null>(null);

  useEffect(() => {
    if (userId === undefined) return; // Clerk still loading: decide once it knows
    if (cacheOwner.current !== null && cacheOwner.current !== userId) {
      // resetQueries, not clear: clear() empties the cache but a page already on
      // screen keeps its last data. reset wipes every query's data and makes the
      // mounted ones fetch again as the new user.
      void queryClient.resetQueries();
    }
    cacheOwner.current = userId;
  }, [userId, queryClient]);
}
