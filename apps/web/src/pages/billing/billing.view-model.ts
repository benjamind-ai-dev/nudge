import { useCallback, useEffect, useState } from "react";
import { useSearchParams } from "react-router";
import {
  useBillingStatus,
  useCreateCheckout,
  useCreatePortal,
  useRefreshBillingStatus,
} from "../../queries/use-billing";
import type { BillingPlan } from "../../api/billing.api";

export function useBillingViewModel() {
  const { data: status, isLoading, error } = useBillingStatus();
  const checkout = useCreateCheckout();
  const portal = useCreatePortal();
  const refreshBillingStatus = useRefreshBillingStatus();
  const [searchParams, setSearchParams] = useSearchParams();

  const redirectStatus = searchParams.get("status") as "success" | "cancelled" | null;

  useEffect(() => {
    if (searchParams.get("portal_return") === "1") {
      void refreshBillingStatus();
      setSearchParams((p) => { p.delete("portal_return"); return p; }, { replace: true });
    }
  }, [searchParams, refreshBillingStatus, setSearchParams]);

  const hasActiveSubscription =
    status?.has_stripe_customer === true && status.status !== "canceled";

  const currentPlanId =
    !status?.cancel_at_period_end &&
    (status?.status === "active" || status?.status === "trial")
      ? (status.plan ?? null)
      : null;

  const [actionError, setActionError] = useState<string | null>(null);

  const { mutateAsync: startCheckout } = checkout;
  const handleCheckout = useCallback(
    async (plan: BillingPlan) => {
      setActionError(null);
      try {
        const result = await startCheckout(plan);
        window.location.href = result.checkout_url;
      } catch {
        setActionError("We couldn't start checkout. Please try again in a moment.");
      }
    },
    [startCheckout],
  );

  const { mutateAsync: openPortal } = portal;
  const handlePortal = useCallback(async () => {
    setActionError(null);
    try {
      const result = await openPortal();
      window.location.href = result.portal_url;
    } catch {
      setActionError("We couldn't open the billing portal. Please try again in a moment.");
    }
  }, [openPortal]);

  return {
    status,
    isLoading,
    error,
    redirectStatus,
    actionError,
    hasActiveSubscription,
    currentPlanId,
    isCheckingOut: checkout.isPending,
    isOpeningPortal: portal.isPending,
    handleCheckout,
    handlePortal,
  };
}
