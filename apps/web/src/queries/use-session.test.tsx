import { renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@clerk/clerk-react", () => ({ useAuth: vi.fn() }));

import { useAuth } from "@clerk/clerk-react";
import { useClearCacheWhenSignedOut } from "./use-session";

function signedIn(isSignedIn: boolean | undefined) {
  vi.mocked(useAuth).mockReturnValue({ isSignedIn } as unknown as ReturnType<typeof useAuth>);
}

describe("useClearCacheWhenSignedOut (RD-18)", () => {
  let queryClient: QueryClient;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );

  beforeEach(() => {
    queryClient = new QueryClient();
    queryClient.setQueryData(["invoices", "biz-1"], [{ id: "inv-1" }]);
  });

  it("drops every cached response when the session goes from signed in to signed out", () => {
    signedIn(true);
    const { rerender } = renderHook(() => useClearCacheWhenSignedOut(), { wrapper });
    expect(queryClient.getQueryData(["invoices", "biz-1"])).toBeDefined();

    signedIn(false);
    rerender();
    expect(queryClient.getQueryData(["invoices", "biz-1"])).toBeUndefined();
  });

  it("keeps the cache while signed in", () => {
    signedIn(true);
    const { rerender } = renderHook(() => useClearCacheWhenSignedOut(), { wrapper });
    rerender();
    expect(queryClient.getQueryData(["invoices", "biz-1"])).toBeDefined();
  });

  it("does nothing while Clerk is still loading (isSignedIn undefined)", () => {
    signedIn(undefined);
    const { rerender } = renderHook(() => useClearCacheWhenSignedOut(), { wrapper });
    signedIn(true);
    rerender();
    expect(queryClient.getQueryData(["invoices", "biz-1"])).toBeDefined();
  });
});
