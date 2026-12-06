import { useCallback } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  createCheckout,
  createPortal,
  getBillingStatus,
  type BillingPlan,
} from "../api/billing.api";

export const billingKeys = {
  status: ["billing", "status"] as const,
};

export function useBillingStatus() {
  return useQuery({
    queryKey: billingKeys.status,
    queryFn: ({ signal }) => getBillingStatus({ signal }).then((r) => r.data),
    refetchOnMount: "always",
    staleTime: 0,
  });
}

export function useCreateCheckout() {
  return useMutation({
    mutationFn: (plan: BillingPlan) => createCheckout(plan).then((r) => r.data),
  });
}

export function useCreatePortal() {
  return useMutation({
    mutationFn: () => createPortal().then((r) => r.data),
  });
}

/** Refetch billing status, e.g. after returning from the Stripe customer portal. */
export function useRefreshBillingStatus() {
  const queryClient = useQueryClient();
  return useCallback(
    () => queryClient.invalidateQueries({ queryKey: billingKeys.status }),
    [queryClient],
  );
}
