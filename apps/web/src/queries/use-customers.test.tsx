import { renderHook, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useCustomers } from "./use-customers";

vi.mock("../api/customers.api", () => ({ getCustomers: vi.fn() }));
import { getCustomers } from "../api/customers.api";

function wrapper({ children }: { children: ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

/** Never resolves: the request stays in flight until its signal aborts it. */
function pendingUntilAborted() {
  vi.mocked(getCustomers).mockImplementation(
    (_params, opts) =>
      new Promise((_resolve, reject) => {
        opts?.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      }),
  );
}

const signalOfCall = (n: number) => vi.mocked(getCustomers).mock.calls[n][1]?.signal;

describe("useCustomers request cancellation", () => {
  it("aborts the in-flight request when the search changes", async () => {
    pendingUntilAborted();
    const { rerender } = renderHook((search: string) => useCustomers({ businessId: "b1", search }), {
      wrapper,
      initialProps: "ac",
    });
    await waitFor(() => expect(getCustomers).toHaveBeenCalledTimes(1));
    expect(signalOfCall(0)?.aborted).toBe(false);

    rerender("acme");

    await waitFor(() => expect(getCustomers).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(signalOfCall(0)?.aborted).toBe(true));
    expect(signalOfCall(1)?.aborted).toBe(false);
  });

  it("aborts the in-flight request when the page unmounts", async () => {
    vi.mocked(getCustomers).mockReset();
    pendingUntilAborted();
    const { unmount } = renderHook(() => useCustomers({ businessId: "b1" }), { wrapper });
    await waitFor(() => expect(getCustomers).toHaveBeenCalledTimes(1));

    unmount();

    await waitFor(() => expect(signalOfCall(0)?.aborted).toBe(true));
  });
});
