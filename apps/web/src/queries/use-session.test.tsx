import { renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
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
