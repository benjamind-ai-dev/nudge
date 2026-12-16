import { useCallback, useMemo, useState } from "react";
import { useLocation } from "react-router";
import { useClerk, useUser } from "@clerk/clerk-react";
import { useBusinesses, type BusinessWithConnections } from "../queries/use-businesses";
import { useActiveBusinessId } from "../lib/hooks/use-active-business-id";
import { useNow } from "../lib/hooks/use-now";
import { providerName } from "../lib/provider";
import { useNeedsYou } from "../queries/use-dashboard";

export type NavIcon = "home" | "invoices" | "follow-ups" | "settings";

export interface ShellNavItem {
  to: string;
  label: string;
  icon: NavIcon;
  isActive: boolean;
  /** Home only: how many things need the owner. Null hides the badge. */
  count: number | null;
}

export interface SyncStatus {
  text: string;
  /** True when the connection is down — rendered in the problem colour. */
  isProblem: boolean;
}

/**
 * The 4 nav items. Until the new pages land (RD-02/06/07), each points at the
 * closest existing page and stays highlighted on that area's old routes.
 */
const NAV: { to: string; label: string; icon: NavIcon; matches: string[] }[] = [
  { to: "/", label: "Home", icon: "home", matches: ["/"] },
  {
    to: "/get-paid",
    label: "Invoices",
    icon: "invoices",
    matches: ["/get-paid", "/reports", "/invoices"],
  },
  {
    to: "/sequences",
    label: "Follow-ups",
    icon: "follow-ups",
    matches: ["/sequences", "/templates"],
  },
  { to: "/settings", label: "Settings", icon: "settings", matches: ["/settings"] },
];

function isUnder(pathname: string, base: string): boolean {
  return pathname === base || pathname.startsWith(`${base}/`);
}

export function buildNavItems(pathname: string, homeCount: number | null = null): ShellNavItem[] {
  return NAV.map(({ matches, ...item }) => ({
    ...item,
    isActive: matches.some((m) => isUnder(pathname, m)),
    count: item.icon === "home" && homeCount ? homeCount : null,
  }));
}

function relativeAgo(then: Date, now: Date): string {
  const minutes = Math.floor((now.getTime() - then.getTime()) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  return `${days} ${days === 1 ? "day" : "days"} ago`;
}

/** "synced from QuickBooks · 4 min ago" — null until the business resolves. */
export function describeSync(
  business: BusinessWithConnections | undefined,
  now: Date,
): SyncStatus | null {
  if (!business) return null;
  const connection = business.connections.find((c) => c.status === "connected");
  if (!connection) {
    return { text: `${providerName(business.accountingProvider)} disconnected`, isProblem: true };
  }
  // Name the provider that's actually connected, not the one picked at signup.
  const provider = providerName(connection.provider);
  if (!connection.lastSyncAt) {
    return { text: `${provider} · waiting for first sync`, isProblem: false };
  }
  return {
    text: `synced from ${provider} · ${relativeAgo(new Date(connection.lastSyncAt), now)}`,
    isProblem: false,
  };
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .map((p) => Array.from(p)[0]) // whole characters, so an emoji isn't split
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

export function useAppLayoutViewModel() {
  const { pathname } = useLocation();
  const { user } = useUser();
  const { businessId } = useActiveBusinessId();
  // Re-read every 5 min so the sync age and connection state stay true while
  // the app sits open (window-focus refetch is off app-wide).
  const { data: businesses } = useBusinesses({ refetchIntervalMs: 5 * 60_000 });
  const now = useNow();

  const business = businesses?.find((b) => b.id === businessId);
  // Same query (and cache) as Home's "Needs you" list, so the two never disagree.
  const homeCount = useNeedsYou(businessId).data?.total ?? null;
  const navItems = useMemo(() => buildNavItems(pathname, homeCount), [pathname, homeCount]);
  const syncStatus = useMemo(() => describeSync(business, now), [business, now]);

  // User card: the business on top (what the owner thinks of as "the account"),
  // the signed-in email underneath.
  const accountName = business?.name ?? user?.fullName ?? "Account";
  const accountEmail = user?.primaryEmailAddress?.emailAddress ?? "";

  // The account menu names the person who will be signed out, not the business.
  // null until Clerk knows who it is.
  const userName = user?.fullName || accountEmail || null;

  // Sign out (RD-18). Clerk owns the redirect: with no router wired into
  // ClerkProvider it is a full page load to /sign-in, which wipes memory.
  // UserQueryProvider (main.tsx) also gives every signed-in user their own query
  // cache, however the session ends.
  const clerk = useClerk();
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);

  const signOut = useCallback(async () => {
    setSignOutError(null);
    setIsSigningOut(true);
    try {
      await clerk.signOut({ redirectUrl: "/sign-in" });
    } catch {
      setIsSigningOut(false);
      setSignOutError("Couldn't sign out. Try again.");
    }
    // On success the page is unloading to /sign-in: stay "Signing out…" so a
    // second click can't fire another sign out.
  }, [clerk]);

  // A failure from an earlier attempt is not news the next time the menu opens.
  const onMenuOpen = useCallback(() => setSignOutError(null), []);

  return {
    navItems,
    syncStatus,
    accountName,
    accountEmail,
    accountInitials: initials(accountName),
    userName,
    signOut,
    isSigningOut,
    signOutError,
    onMenuOpen,
  };
}
