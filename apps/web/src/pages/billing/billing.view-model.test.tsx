import { renderHook, act } from "@testing-library/react";
import { vi, describe, it, expect, beforeEach } from "vitest";
import { MemoryRouter } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useBillingViewModel } from "./billing.view-model";
import type { BillingStatus } from "../../api/billing.api";

vi.mock("../../queries/use-billing", () => ({
  useBillingStatus: vi.fn(),
  useCreateCheckout: vi.fn(),
  useCreatePortal: vi.fn(),
  useRefreshBillingStatus: vi.fn(),
}));

import {
  useBillingStatus,
  useCreateCheckout,
  useCreatePortal,
  useRefreshBillingStatus,
} from "../../queries/use-billing";

const checkoutMutateAsync = vi.fn();
const portalMutateAsync = vi.fn();
const refreshBillingStatus = vi.fn();

function mockMutations({ checkoutPending = false, portalPending = false } = {}) {
  vi.mocked(useCreateCheckout).mockReturnValue({
    mutateAsync: checkoutMutateAsync,
    isPending: checkoutPending,
  } as unknown as ReturnType<typeof useCreateCheckout>);
  vi.mocked(useCreatePortal).mockReturnValue({
    mutateAsync: portalMutateAsync,
    isPending: portalPending,
  } as unknown as ReturnType<typeof useCreatePortal>);
  vi.mocked(useRefreshBillingStatus).mockReturnValue(refreshBillingStatus);
}

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>
    <MemoryRouter>{children}</MemoryRouter>
  </QueryClientProvider>
);

const mockStatus = (overrides: Partial<BillingStatus> = {}): BillingStatus => ({
  plan: null,
  status: "trial",
  current_period_end: null,
  cancel_at_period_end: false,
  trial_ends_at: new Date(Date.now() + 14 * 86400000).toISOString(),
  has_stripe_customer: false,
  ...overrides,
});

describe("useBillingViewModel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useBillingStatus).mockReturnValue({
      data: mockStatus(),
      isLoading: false,
      error: null,
    } as ReturnType<typeof useBillingStatus>);
    mockMutations();
  });

  it("returns status and loading state", () => {
    const { result } = renderHook(() => useBillingViewModel(), { wrapper });
    expect(result.current.status?.status).toBe("trial");
    expect(result.current.isLoading).toBe(false);
  });

  it("hasActiveSubscription is false on trial", () => {
    const { result } = renderHook(() => useBillingViewModel(), { wrapper });
    expect(result.current.hasActiveSubscription).toBe(false);
  });

  it("hasActiveSubscription is true on active status", () => {
    vi.mocked(useBillingStatus).mockReturnValue({
      data: mockStatus({ status: "active", plan: "starter", has_stripe_customer: true }),
      isLoading: false,
      error: null,
    } as ReturnType<typeof useBillingStatus>);
    const { result } = renderHook(() => useBillingViewModel(), { wrapper });
    expect(result.current.hasActiveSubscription).toBe(true);
  });

  it("currentPlanId is null when cancel_at_period_end is true", () => {
    vi.mocked(useBillingStatus).mockReturnValue({
      data: mockStatus({ status: "active", plan: "starter", has_stripe_customer: true, cancel_at_period_end: true }),
      isLoading: false,
      error: null,
    } as ReturnType<typeof useBillingStatus>);
    const { result } = renderHook(() => useBillingViewModel(), { wrapper });
    expect(result.current.currentPlanId).toBeNull();
  });

  it("currentPlanId returns plan when active and not cancelling", () => {
    vi.mocked(useBillingStatus).mockReturnValue({
      data: mockStatus({ status: "active", plan: "starter", has_stripe_customer: true, cancel_at_period_end: false }),
      isLoading: false,
      error: null,
    } as ReturnType<typeof useBillingStatus>);
    const { result } = renderHook(() => useBillingViewModel(), { wrapper });
    expect(result.current.currentPlanId).toBe("starter");
  });

  it("handleCheckout redirects to checkout URL", async () => {
    Object.defineProperty(window, "location", {
      value: { href: "" },
      writable: true,
    });
    checkoutMutateAsync.mockResolvedValue({ checkout_url: "https://checkout.stripe.com/test" });

    const { result } = renderHook(() => useBillingViewModel(), { wrapper });
    await act(() => result.current.handleCheckout("starter"));

    expect(checkoutMutateAsync).toHaveBeenCalledWith("starter");
    expect(window.location.href).toBe("https://checkout.stripe.com/test");
  });

  it("exposes the mutations' pending state", () => {
    mockMutations({ checkoutPending: true, portalPending: true });
    const { result } = renderHook(() => useBillingViewModel(), { wrapper });
    expect(result.current.isCheckingOut).toBe(true);
    expect(result.current.isOpeningPortal).toBe(true);
  });

  it("refreshes billing status when returning from the portal", () => {
    const portalReturnWrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={new QueryClient()}>
        <MemoryRouter initialEntries={["/billing?portal_return=1"]}>{children}</MemoryRouter>
      </QueryClientProvider>
    );
    renderHook(() => useBillingViewModel(), { wrapper: portalReturnWrapper });
    expect(refreshBillingStatus).toHaveBeenCalledTimes(1);
  });

  it("shows an error instead of rejecting when checkout fails", async () => {
    Object.defineProperty(window, "location", { value: { href: "" }, writable: true });
    checkoutMutateAsync.mockRejectedValue(new Error("API error: 500"));

    const { result } = renderHook(() => useBillingViewModel(), { wrapper });
    await act(() => result.current.handleCheckout("starter"));

    expect(result.current.actionError).toMatch(/couldn't start checkout/);
    expect(window.location.href).toBe("");
  });

  it("shows an error instead of rejecting when the portal fails", async () => {
    portalMutateAsync.mockRejectedValue(new Error("Network error"));

    const { result } = renderHook(() => useBillingViewModel(), { wrapper });
    await act(() => result.current.handlePortal());

    expect(result.current.actionError).toMatch(/billing portal/);
  });

  it("handlePortal redirects to portal URL", async () => {
    Object.defineProperty(window, "location", {
      value: { href: "" },
      writable: true,
    });
    portalMutateAsync.mockResolvedValue({ portal_url: "https://billing.stripe.com/test" });

    const { result } = renderHook(() => useBillingViewModel(), { wrapper });
    await act(() => result.current.handlePortal());

    expect(portalMutateAsync).toHaveBeenCalled();
    expect(window.location.href).toBe("https://billing.stripe.com/test");
  });
});
