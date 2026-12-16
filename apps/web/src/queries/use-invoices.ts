import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { getInvoiceBuckets, listInvoices } from "../api/invoices.api";

const PAGE_LIMIT = 100;
// Backstop so a large account can't trigger an unbounded fetch loop.
const MAX_PAGES = 20;

/**
 * Loads invoices page-by-page via cursor. The view model auto-advances through
 * all pages (up to MAX_PAGES) so it can sort/search/filter/paginate the full
 * set client-side.
 */
export function useInvoicesInfinite(businessId: string) {
  return useInfiniteQuery({
    queryKey: ["invoices", "infinite", businessId],
    queryFn: ({ pageParam, signal }) =>
      listInvoices(
        {
          businessId,
          limit: PAGE_LIMIT,
          cursor: pageParam ?? undefined,
        },
        { signal },
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage, allPages) =>
      allPages.length >= MAX_PAGES ? undefined : lastPage.pagination.nextCursor,
    enabled: Boolean(businessId),
    staleTime: 30_000,
  });
}

export function useCustomerOverdueInvoices(businessId: string, customerId: string) {
  return useQuery({
    queryKey: ["invoices", "overdue", businessId, customerId],
    queryFn: ({ signal }) =>
      listInvoices({ businessId, customerId, status: "overdue", limit: 100 }, { signal }),
    enabled: Boolean(businessId && customerId),
    staleTime: 30_000,
  });
}

/** Sums and counts per invoice bucket (RD-12): the Home bar and the Invoices tabs. */
export function useInvoiceBuckets(businessId: string) {
  return useQuery({
    queryKey: ["invoices", "buckets", businessId],
    queryFn: ({ signal }) => getInvoiceBuckets(businessId, { signal }).then((r) => r.data),
    enabled: Boolean(businessId),
    // Refetch whenever Home opens: follow-ups are started and stopped on other pages.
    staleTime: 0,
  });
}
