import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";

/**
 * Drops every cached server response. Called on sign out so the next account
 * signed in on this browser never sees the previous account's data.
 */
export function useClearServerCache(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => queryClient.clear(), [queryClient]);
}
