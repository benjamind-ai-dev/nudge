import { useCallback, useEffect, useRef } from "react";
import { useAuth } from "@clerk/clerk-react";
import { useQueryClient } from "@tanstack/react-query";

/**
 * Drops every cached server response. Called on sign out so the next account
 * signed in on this browser never sees the previous account's data.
 */
export function useClearServerCache(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => queryClient.clear(), [queryClient]);
}

/**
 * Safety net for sign out (RD-18): the moment the Clerk session goes from
 * signed in to signed out, however that happened (menu, another tab, expiry,
 * a sign-out call that failed after clearing the session locally), drop the
 * cache. Mount once, at the app root.
 */
export function useClearCacheWhenSignedOut(): void {
  const { isSignedIn } = useAuth();
  const queryClient = useQueryClient();
  const wasSignedIn = useRef(false);

  useEffect(() => {
    if (isSignedIn === undefined) return; // Clerk still loading
    if (wasSignedIn.current && !isSignedIn) queryClient.clear();
    wasSignedIn.current = isSignedIn;
  }, [isSignedIn, queryClient]);
}
