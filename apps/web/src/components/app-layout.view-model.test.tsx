import { act, renderHook } from "@testing-library/react";
import { vi, describe, it, expect, beforeEach } from "vitest";
import { MemoryRouter } from "react-router";
import type { ReactNode } from "react";
import type { BusinessWithConnections } from "../api/businesses.api";

vi.mock("@clerk/clerk-react", () => ({ useUser: vi.fn(), useClerk: vi.fn() }));
vi.mock("../queries/use-businesses", () => ({ useBusinesses: vi.fn() }));
vi.mock("../lib/hooks/use-active-business-id", () => ({ useActiveBusinessId: vi.fn() }));
vi.mock("../lib/hooks/use-now", () => ({ useNow: vi.fn() }));
vi.mock("../queries/use-dashboard", () => ({ useNeedsYou: vi.fn() }));

import { useClerk, useUser } from "@clerk/clerk-react";
import { useBusinesses } from "../queries/use-businesses";
import { useActiveBusinessId } from "../lib/hooks/use-active-business-id";
import { useNow } from "../lib/hooks/use-now";
import { useNeedsYou } from "../queries/use-dashboard";
import {
  buildNavItems,
  describeSync,
  initials,
  useAppLayoutViewModel,
} from "./app-layout.view-model";

const NOW = new Date("2026-12-15T12:00:00Z");

function makeUser(overrides: { fullName?: string | null; email?: string } = {}) {
  const { fullName = "Dana Owner", email = "owner@northwind.test" } = overrides;
  return { user: { fullName, primaryEmailAddress: { emailAddress: email } } } as unknown as ReturnType<
    typeof useUser
  >;
}
const minutesBefore = (m: number) => new Date(NOW.getTime() - m * 60_000).toISOString();

function makeBusiness(overrides: Partial<BusinessWithConnections> = {}): BusinessWithConnections {
  return {
    id: "biz-1",
    name: "Northwind Supply",
    accountingProvider: "quickbooks",
    senderName: "Northwind",
    senderEmail: "ar@northwind.test",
    timezone: "America/New_York",
    emailSignature: null,
    isActive: true,
    connections: [{ provider: "quickbooks", status: "connected", lastSyncAt: minutesBefore(4) }],
    ...overrides,
  };
}

function activeOf(pathname: string): string[] {
  return buildNavItems(pathname)
    .filter((i) => i.isActive)
    .map((i) => i.label);
}

describe("buildNavItems", () => {
  it("has the 4 items in order", () => {
    expect(buildNavItems("/").map((i) => i.label)).toEqual([
      "Home",
      "Invoices",
      "Follow-ups",
      "Settings",
    ]);
  });

  it.each([
    ["/", "Home"],
    ["/get-paid", "Invoices"],
    ["/reports", "Invoices"],
    ["/sequences", "Follow-ups"],
    ["/sequences/abc", "Follow-ups"],
    ["/templates/new", "Follow-ups"],
    ["/settings", "Settings"],
    ["/settings/billing", "Settings"],
  ])("%s highlights %s only", (path, label) => {
    expect(activeOf(path)).toEqual([label]);
  });

  it("points Home at / (RD-03)", () => {
    expect(buildNavItems("/settings").find((i) => i.label === "Home")?.to).toBe("/");
  });

  it("does not match a route that only shares a prefix", () => {
    expect(activeOf("/settingsx")).toEqual([]);
  });
});

describe("describeSync", () => {
  it("is null until the business resolves", () => {
    expect(describeSync(undefined, NOW)).toBeNull();
  });

  it.each([
    [0, "synced from QuickBooks · just now"],
    [4, "synced from QuickBooks · 4 min ago"],
    [59, "synced from QuickBooks · 59 min ago"],
    [60, "synced from QuickBooks · 1 h ago"],
    [60 * 24, "synced from QuickBooks · 1 day ago"],
    [60 * 24 * 3, "synced from QuickBooks · 3 days ago"],
  ])("%i minutes after the sync reads %s", (m, text) => {
    const business = makeBusiness({
      connections: [{ provider: "quickbooks", status: "connected", lastSyncAt: minutesBefore(m) }],
    });
    expect(describeSync(business, NOW)).toEqual({ text, isProblem: false });
  });

  it("names Xero for Xero businesses", () => {
    const business = makeBusiness({
      accountingProvider: "xero",
      connections: [{ provider: "xero", status: "connected", lastSyncAt: minutesBefore(4) }],
    });
    expect(describeSync(business, NOW)?.text).toBe("synced from Xero · 4 min ago");
  });

  it("names the connected provider, not the one picked at signup", () => {
    const business = makeBusiness({
      accountingProvider: "quickbooks",
      connections: [
        { provider: "quickbooks", status: "disconnected", lastSyncAt: null },
        { provider: "xero", status: "connected", lastSyncAt: minutesBefore(4) },
      ],
    });
    expect(describeSync(business, NOW)?.text).toBe("synced from Xero · 4 min ago");
  });

  it("says so before the first sync", () => {
    const business = makeBusiness({
      connections: [{ provider: "quickbooks", status: "connected", lastSyncAt: null }],
    });
    expect(describeSync(business, NOW)).toEqual({
      text: "QuickBooks · waiting for first sync",
      isProblem: false,
    });
  });

  it("flags a disconnected provider as a problem", () => {
    const business = makeBusiness({
      connections: [{ provider: "quickbooks", status: "disconnected", lastSyncAt: minutesBefore(4) }],
    });
    expect(describeSync(business, NOW)).toEqual({
      text: "QuickBooks disconnected",
      isProblem: true,
    });
  });
});

describe("initials", () => {
  it("takes the first letters of the first two words", () => {
    expect(initials("Northwind Supply Co")).toBe("NS");
    expect(initials("acme")).toBe("A");
  });

  it("keeps an emoji whole", () => {
    expect(initials("🚀 Rocket Co")).toBe("🚀R");
  });
});

describe("useAppLayoutViewModel", () => {
  const wrapperAt =
    (path: string) =>
    ({ children }: { children: ReactNode }) => (
      <MemoryRouter initialEntries={[path]}>{children}</MemoryRouter>
    );

  beforeEach(() => {
    vi.mocked(useNow).mockReturnValue(NOW);
    vi.mocked(useUser).mockReturnValue(makeUser());
    vi.mocked(useClerk).mockReturnValue({ signOut: vi.fn() } as unknown as ReturnType<typeof useClerk>);
    vi.mocked(useActiveBusinessId).mockReturnValue({
      businessId: "biz-1",
      senderName: "Northwind",
      timezone: "America/New_York",
      provider: "quickbooks",
      isLoading: false,
      hasMultiple: false,
    });
    vi.mocked(useBusinesses).mockReturnValue({
      data: [makeBusiness()],
    } as unknown as ReturnType<typeof useBusinesses>);
    vi.mocked(useNeedsYou).mockReturnValue({
      data: { items: [], total: 0, isNewAccount: false },
    } as unknown as ReturnType<typeof useNeedsYou>);
  });

  it("shows how many things need the owner next to Home, from the same list Home shows", () => {
    vi.mocked(useNeedsYou).mockReturnValue({
      data: { items: [], total: 5, isNewAccount: false },
    } as unknown as ReturnType<typeof useNeedsYou>);
    const { result } = renderHook(() => useAppLayoutViewModel(), { wrapper: wrapperAt("/get-paid") });
    expect(useNeedsYou).toHaveBeenCalledWith("biz-1");
    expect(result.current.navItems.map((i) => [i.label, i.count])).toEqual([
      ["Home", 5],
      ["Invoices", null],
      ["Follow-ups", null],
      ["Settings", null],
    ]);
  });

  it("shows no count when nothing needs the owner or the list hasn't loaded", () => {
    const { result } = renderHook(() => useAppLayoutViewModel(), { wrapper: wrapperAt("/") });
    expect(result.current.navItems[0].count).toBeNull();

    vi.mocked(useNeedsYou).mockReturnValue({ data: undefined } as unknown as ReturnType<typeof useNeedsYou>);
    const loading = renderHook(() => useAppLayoutViewModel(), { wrapper: wrapperAt("/") });
    expect(loading.result.current.navItems[0].count).toBeNull();
  });

  it("shows the active business and the signed-in email on the user card", () => {
    const { result } = renderHook(() => useAppLayoutViewModel(), { wrapper: wrapperAt("/dashboard") });
    expect(result.current.accountName).toBe("Northwind Supply");
    expect(result.current.accountEmail).toBe("owner@northwind.test");
    expect(result.current.accountInitials).toBe("NS");
  });

  it("re-reads businesses every 5 minutes so the sync label stays true", () => {
    renderHook(() => useAppLayoutViewModel(), { wrapper: wrapperAt("/dashboard") });
    expect(useBusinesses).toHaveBeenCalledWith({ refetchIntervalMs: 300_000 });
  });

  it("highlights the item for the current route", () => {
    const { result } = renderHook(() => useAppLayoutViewModel(), { wrapper: wrapperAt("/templates") });
    expect(result.current.navItems.find((i) => i.isActive)?.label).toBe("Follow-ups");
  });

  it("builds the sync label from the active business", () => {
    const { result } = renderHook(() => useAppLayoutViewModel(), { wrapper: wrapperAt("/dashboard") });
    expect(result.current.syncStatus).toEqual({
      text: "synced from QuickBooks · 4 min ago",
      isProblem: false,
    });
  });

  it("falls back to the user's name and hides the sync label before businesses load", () => {
    vi.mocked(useActiveBusinessId).mockReturnValue({
      businessId: "",
      senderName: "",
      timezone: "",
      provider: "",
      isLoading: true,
      hasMultiple: false,
    });
    vi.mocked(useBusinesses).mockReturnValue({
      data: undefined,
    } as unknown as ReturnType<typeof useBusinesses>);
    const { result } = renderHook(() => useAppLayoutViewModel(), { wrapper: wrapperAt("/dashboard") });
    expect(result.current.accountName).toBe("Dana Owner");
    expect(result.current.syncStatus).toBeNull();
  });
});

describe("useAppLayoutViewModel — sign out (RD-18)", () => {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <MemoryRouter initialEntries={["/dashboard"]}>{children}</MemoryRouter>
  );
  const signOut = vi.fn();

  beforeEach(() => {
    signOut.mockReset().mockResolvedValue(undefined);
    vi.mocked(useNow).mockReturnValue(NOW);
    vi.mocked(useUser).mockReturnValue(makeUser());
    vi.mocked(useClerk).mockReturnValue({ signOut } as unknown as ReturnType<typeof useClerk>);
    vi.mocked(useActiveBusinessId).mockReturnValue({
      businessId: "biz-1",
      senderName: "Northwind",
      timezone: "America/New_York",
      provider: "quickbooks",
      isLoading: false,
      hasMultiple: false,
    });
    vi.mocked(useBusinesses).mockReturnValue({
      data: [makeBusiness()],
    } as unknown as ReturnType<typeof useBusinesses>);
    vi.mocked(useNeedsYou).mockReturnValue({
      data: { items: [], total: 0, isNewAccount: false },
    } as unknown as ReturnType<typeof useNeedsYou>);
  });

  it("asks Clerk to sign out and land on /sign-in (UserQueryProvider gives each user their own cache)", async () => {
    const { result } = renderHook(() => useAppLayoutViewModel(), { wrapper });
    await act(() => result.current.signOut());
    expect(signOut).toHaveBeenCalledWith({ redirectUrl: "/sign-in" });
    expect(result.current.signOutError).toBeNull();
  });

  it("names the signed-in person in the menu, not the business", () => {
    const { result } = renderHook(() => useAppLayoutViewModel(), { wrapper });
    expect(result.current.userName).toBe("Dana Owner");
    expect(result.current.accountName).toBe("Northwind Supply");
  });

  it("falls back to the email when the person has no name", () => {
    vi.mocked(useUser).mockReturnValue(makeUser({ fullName: null }));
    const { result } = renderHook(() => useAppLayoutViewModel(), { wrapper });
    expect(result.current.userName).toBe("owner@northwind.test");
  });

  it("keeps the session and the data, and says so, when Clerk fails", async () => {
    signOut.mockRejectedValueOnce(new Error("network"));
    const { result } = renderHook(() => useAppLayoutViewModel(), { wrapper });
    await act(() => result.current.signOut());
    expect(result.current.signOutError).toBe("Couldn't sign out. Try again.");
    expect(result.current.isSigningOut).toBe(false);
  });

  it("forgets an old error when the menu opens again", async () => {
    signOut.mockRejectedValueOnce(new Error("network"));
    const { result } = renderHook(() => useAppLayoutViewModel(), { wrapper });
    await act(() => result.current.signOut());
    act(() => result.current.onMenuOpen());
    expect(result.current.signOutError).toBeNull();
  });

  it("stays 'signing out' after Clerk accepts, so a second click can't fire again", async () => {
    const { result } = renderHook(() => useAppLayoutViewModel(), { wrapper });
    await act(() => result.current.signOut());
    expect(result.current.isSigningOut).toBe(true);
  });

  it("has no name to show until Clerk knows who is signed in", () => {
    vi.mocked(useUser).mockReturnValue({ user: undefined } as unknown as ReturnType<typeof useUser>);
    const { result } = renderHook(() => useAppLayoutViewModel(), { wrapper });
    expect(result.current.userName).toBeNull();
  });

  it("is not signing out until asked", () => {
    const { result } = renderHook(() => useAppLayoutViewModel(), { wrapper });
    expect(result.current.isSigningOut).toBe(false);
    expect(signOut).not.toHaveBeenCalled();
  });
});
