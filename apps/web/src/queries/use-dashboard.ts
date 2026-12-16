import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  getComingUp,
  getDashboardSummary,
  getNeedsYou,
  listNeedsAttention,
  markNeedsYouHandled,
  listRecentWins,
} from "../api/dashboard.api";
import { triggerManualSync } from "../api/businesses.api";

export const dashboardKeys = {
  summary: (businessId: string) => ["dashboard", "summary", businessId] as const,
  needsAttention: (businessId: string, limit: number) =>
    ["dashboard", "needs-attention", businessId, limit] as const,
  recentWins: (businessId: string, limit: number) =>
    ["dashboard", "recent-wins", businessId, limit] as const,
  comingUp: (businessId: string, limit: number) =>
    ["dashboard", "coming-up", businessId, limit] as const,
  needsYou: (businessId: string, limit: number) =>
    ["dashboard", "needs-you", businessId, limit] as const,
};

/** Home and the sidebar count read the same list: one limit, one cache entry. */
export const NEEDS_YOU_LIMIT = 20;

export function useDashboardSummary(businessId: string) {
  return useQuery({
    queryKey: dashboardKeys.summary(businessId),
    queryFn: ({ signal }) => getDashboardSummary(businessId, { signal }).then((r) => r.data),
    enabled: Boolean(businessId),
    staleTime: 30_000,
  });
}

export function useNeedsAttention(businessId: string, limit = 10) {
  return useQuery({
    queryKey: dashboardKeys.needsAttention(businessId, limit),
    queryFn: ({ signal }) => listNeedsAttention({ businessId, limit }, { signal }).then((r) => r.data),
    enabled: Boolean(businessId),
    staleTime: 30_000,
  });
}

export function useRecentWins(businessId: string, limit = 5) {
  return useQuery({
    queryKey: dashboardKeys.recentWins(businessId, limit),
    queryFn: ({ signal }) => listRecentWins({ businessId, limit }, { signal }).then((r) => r.data),
    enabled: Boolean(businessId),
    staleTime: 30_000,
  });
}

export function useComingUp(businessId: string, limit = 10) {
  return useQuery({
    queryKey: dashboardKeys.comingUp(businessId, limit),
    queryFn: ({ signal }) => getComingUp({ businessId, limit }, { signal }).then((r) => r.data),
    enabled: Boolean(businessId),
    // Refetch whenever Home opens: follow-ups are started and stopped on other pages.
    staleTime: 0,
    // Keep the list true while Home sits open: sent emails drop off, next steps appear.
    refetchInterval: 60_000,
  });
}

/**
 * Home's "Needs you" list (and the sidebar count, from the same cache entry).
 * `poll`: re-check every minute; only Home asks for it, so other pages don't
 * run the list query all day.
 */
export function useNeedsYou(businessId: string, { poll = false }: { poll?: boolean } = {}) {
  return useQuery({
    queryKey: dashboardKeys.needsYou(businessId, NEEDS_YOU_LIMIT),
    queryFn: ({ signal }) =>
      getNeedsYou({ businessId, limit: NEEDS_YOU_LIMIT }, { signal }).then((r) => r.data),
    enabled: Boolean(businessId),
    // The app default staleTime (30s): a heavy query the sidebar reads on every
    // page. Every saved change refreshes it (user-query-provider's
    // MutationCache); Home's minute poll catches replies and alerts.
    refetchInterval: poll ? 60_000 : false,
  });
}

export function useMarkNeedsYouHandled() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: markNeedsYouHandled,
    // Success already refreshes the list (user-query-provider's MutationCache);
    // a 409 means something newer came in, so refresh then too.
    onError: () => qc.invalidateQueries({ queryKey: ["dashboard", "needs-you"] }),
  });
}

export function useTriggerSync() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (businessId: string) =>
      triggerManualSync(businessId).then((r) => r.data),
    onSuccess: () => {
      // Sync is async on the worker; refresh dashboard data so a quick sync
      // surfaces without a manual reload.
      qc.invalidateQueries({ queryKey: ["dashboard"] });
      // Home's "Owed to you" reads the invoice buckets.
      qc.invalidateQueries({ queryKey: ["invoices"] });
    },
  });
}
