import { useMemo } from "react";
import { useLocation } from "react-router";
import { useUser } from "@clerk/clerk-react";
import { useBusinesses, type BusinessWithConnections } from "../queries/use-businesses";
import { useActiveBusinessId } from "../lib/hooks/use-active-business-id";
import { useNow } from "../lib/hooks/use-now";

export type NavIcon = "home" | "invoices" | "follow-ups" | "settings";

export interface ShellNavItem {
  to: string;
  label: string;
  icon: NavIcon;
  isActive: boolean;
}

export interface SyncStatus {
  text: string;
  /** True when the connection is down — rendered in the problem colour. */
  isProblem: boolean;
}

/**
 * The 4 nav items. Until the new pages land (RD-02/03/06), each points at the
 * closest existing page and stays highlighted on that area's old routes.
 */
const NAV: { to: string; label: string; icon: NavIcon; matches: string[] }[] = [
  { to: "/dashboard", label: "Home", icon: "home", matches: ["/dashboard"] },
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

export function buildNavItems(pathname: string): ShellNavItem[] {
  return NAV.map(({ matches, ...item }) => ({
    ...item,
    isActive: matches.some((m) => isUnder(pathname, m)),
  }));
}

const PROVIDER_NAMES: Record<BusinessWithConnections["accountingProvider"], string> = {
  quickbooks: "QuickBooks",
  xero: "Xero",
};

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
  const provider = PROVIDER_NAMES[business.accountingProvider] ?? business.accountingProvider;
  const connection = business.connections.find((c) => c.status === "connected");
  if (!connection) return { text: `${provider} disconnected`, isProblem: true };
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
    .map((p) => p[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

export function useAppLayoutViewModel() {
  const { pathname } = useLocation();
  const { user } = useUser();
  const { businessId } = useActiveBusinessId();
  const { data: businesses } = useBusinesses();
  const now = useNow();

  const business = businesses?.find((b) => b.id === businessId);
  const navItems = useMemo(() => buildNavItems(pathname), [pathname]);
  const syncStatus = useMemo(() => describeSync(business, now), [business, now]);

  // User card: the business on top (what the owner thinks of as "the account"),
  // the signed-in email underneath.
  const accountName = business?.name ?? user?.fullName ?? "Account";
  const accountEmail = user?.primaryEmailAddress?.emailAddress ?? "";

  return {
    navItems,
    syncStatus,
    accountName,
    accountEmail,
    accountInitials: initials(accountName),
  };
}
