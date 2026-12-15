import { useMutation, useQuery } from "@tanstack/react-query";
import {
  createBusiness,
  listBusinesses,
  triggerManualSync,
  type BusinessWithConnections,
  type CreateBusinessInput,
} from "../api/businesses.api";

/**
 * `refetchIntervalMs` keeps this observer fresh while a page stays open (the
 * shell's "synced N min ago" label). Other callers leave it off.
 */
export function useBusinesses(options: { refetchIntervalMs?: number } = {}) {
  return useQuery({
    queryKey: ["businesses"],
    queryFn: ({ signal }) => listBusinesses({ signal }).then((r) => r.data),
    refetchInterval: options.refetchIntervalMs,
  });
}

export function useCreateBusiness() {
  return useMutation({
    mutationFn: (input: CreateBusinessInput) =>
      createBusiness(input).then((r) => r.data),
  });
}

export function useTriggerManualSync() {
  return useMutation({
    mutationFn: ({ businessId, full }: { businessId: string; full?: boolean }) =>
      triggerManualSync(businessId, { full }).then((r) => r.data),
  });
}

export type { BusinessWithConnections };
