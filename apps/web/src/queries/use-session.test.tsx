import { render, renderHook, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import { memo, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@clerk/clerk-react", () => ({ useAuth: vi.fn() }));

import { useAuth } from "@clerk/clerk-react";
import { useClearCacheWhenUserChanges } from "./use-session";

/** Clerk's userId: undefined while loading, null when signed out, else the user. */
function session(userId: string | null | undefined) {
  vi.mocked(useAuth).mockReturnValue({ userId } as unknown as ReturnType<typeof useAuth>);
}

describe("useClearCacheWhenUserChanges (RD-18)", () => {
  let queryClient: QueryClient;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  const cached = () => queryClient.getQueryData(["businesses"]);

  beforeEach(() => {
    queryClient = new QueryClient();
    queryClient.setQueryData(["businesses"], [{ id: "biz-a" }]);
  });

  function walk(...steps: (string | null | undefined)[]) {
    session(steps[0]);
    const { rerender } = renderHook(() => useClearCacheWhenUserChanges(), { wrapper });
    for (const step of steps.slice(1)) {
      session(step);
      rerender();
    }
  }

  it("clears when the user signs out", () => {
    walk("user_a", null);
    expect(cached()).toBeUndefined();
  });

  it("clears when the session switches straight to another user", () => {
    walk("user_a", "user_b");
    expect(cached()).toBeUndefined();
  });

  it("clears when a sign out happens across a Clerk reload (loading in between)", () => {
    walk("user_a", undefined, null);
    expect(cached()).toBeUndefined();
  });

  it("keeps the cache while the same user stays signed in, even across a reload", () => {
    walk("user_a", undefined, "user_a");
    expect(cached()).toBeDefined();
  });

  it("keeps the cache on first sign in (nothing to protect yet)", () => {
    walk(undefined, null, "user_a");
    expect(cached()).toBeDefined();
  });
});

describe("useClearCacheWhenUserChanges — screens already showing data (RD-18)", () => {
  it("a page that does not re-render drops the old user's data and shows the new user's", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let currentUser = "user_a";
    const fetchInvoices = vi.fn(async () => `${currentUser}'s invoices`);

    function Bridge() {
      useClearCacheWhenUserChanges();
      return null;
    }
    // memo with no props: re-renders only when its own query notifies it.
    const InvoicesPage = memo(function InvoicesPage() {
      const { data } = useQuery({ queryKey: ["invoices"], queryFn: fetchInvoices, staleTime: Infinity });
      return <p data-testid="page">{data ?? "loading"}</p>;
    });
    // sessionTick only forces App (and so Bridge) to re-render, like a Clerk session change.
    function App({ sessionTick }: { sessionTick: number }) {
      void sessionTick;
      return (
        <QueryClientProvider client={queryClient}>
          <Bridge />
          <InvoicesPage />
        </QueryClientProvider>
      );
    }

    session("user_a");
    const { rerender } = render(<App sessionTick={0} />);
    await waitFor(() => expect(screen.getByTestId("page").textContent).toBe("user_a's invoices"));

    currentUser = "user_b";
    session("user_b");
    rerender(<App sessionTick={1} />);

    await waitFor(() => expect(screen.getByTestId("page").textContent).toBe("user_b's invoices"));
    expect(fetchInvoices).toHaveBeenCalledTimes(2);
  });
});
