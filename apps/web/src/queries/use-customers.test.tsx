import { renderHook, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useCustomers } from "./use-customers";

vi.mock("../api/customers.api", () => ({ getCustomers: vi.fn() }));
import { getCustomers } from "../api/customers.api";

/** One QueryClient per test, shared across rerenders. */
function makeWrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  };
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
  beforeEach(() => {
    vi.mocked(getCustomers).mockReset();
    pendingUntilAborted();
  });

  it("aborts the in-flight request when the search changes", async () => {
    const { rerender } = renderHook((search: string) => useCustomers({ businessId: "b1", search }), {
      wrapper: makeWrapper(),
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
    const { unmount } = renderHook(() => useCustomers({ businessId: "b1" }), {
      wrapper: makeWrapper(),
    });
    await waitFor(() => expect(getCustomers).toHaveBeenCalledTimes(1));

    unmount();

    await waitFor(() => expect(signalOfCall(0)?.aborted).toBe(true));
  });
});
