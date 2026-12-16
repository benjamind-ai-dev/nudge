import { Navigate, Outlet } from "react-router";
import { useBillingStatus } from "../queries/use-billing";
import { PageLoader } from "./common/page-loader";

/**
 * Gates the billing paywall route (/onboarding/billing). A paid (active)
 * user has no reason to see the paywall — send them to the dashboard.
 *
 * Fails toward the paywall: if billing data is absent (error or undefined),
 * the status is not "active" so the paywall is shown. This is the safer
 * direction — the user can always pay again; accidentally skipping billing
 * for an unpaid user would break access.
 */
export function BillingPaywallGate() {
  const { data, isLoading } = useBillingStatus();

  if (isLoading) {
    return <PageLoader />;
  }

  if (data?.status === "active") {
    return <Navigate to="/dashboard" replace />;
  }

  return <Outlet />;
}
