import { apiClient, type RequestOptions } from "./client";

export interface Outstanding {
  totalCents: number;
  count: number;
}

export interface BucketTotal {
  totalCents: number;
  count: number;
}

export interface AgingBuckets {
  current: BucketTotal;
  days1to30: BucketTotal;
  days31to60: BucketTotal;
  days61to90: BucketTotal;
  days90plus: BucketTotal;
}

export interface DashboardSummary {
  outstanding: Outstanding;
  recoveredThisMonth: {
    totalCents: number;
    pctChangeVsLastMonth: number;
  };
  avgDaysToPay: {
    currentDays: number;
    previousDays: number;
  };
  activeSequences: {
    count: number;
  };
  aging: AgingBuckets;
}

export type NeedsAttentionType =
  | "client_replied"
  | "owner_alert_triggered"
  | "disputed"
  | "stale_no_response";

export interface NeedsAttentionItem {
  id: string;
  type: NeedsAttentionType;
  invoiceId: string;
  invoiceNumber: string | null;
  customerId: string;
  customerName: string;
  amountCents: number;
  balanceDueCents: number;
  daysOverdue: number;
  occurredAt: string; // ISO 8601 UTC
  summary: string;
}

export interface RecentWinItem {
  id: string;
  invoiceId: string;
  invoiceNumber: string | null;
  customerId: string;
  customerName: string;
  amountCents: number;
  paidAt: string; // ISO 8601 UTC
}

export function getDashboardSummary(
  businessId: string,
  opts: RequestOptions = {},
): Promise<{ data: DashboardSummary }> {
  return apiClient("/v1/dashboard/summary", { ...opts, params: { businessId } });
}

export function listNeedsAttention(
  params: { businessId: string; limit?: number },
  opts: RequestOptions = {},
): Promise<{ data: NeedsAttentionItem[] }> {
  return apiClient("/v1/dashboard/needs-attention", { ...opts, params });
}

export function listRecentWins(
  params: { businessId: string; limit?: number },
  opts: RequestOptions = {},
): Promise<{ data: RecentWinItem[] }> {
  return apiClient("/v1/dashboard/recent-wins", { ...opts, params });
}

/** One follow-up email Nudge will send soon (Home "Coming up this week"). */
export interface ComingUpItem {
  runId: string;
  invoiceId: string;
  invoiceNumber: string | null;
  customerName: string;
  /** The email's name from the library, or "Reminder N" ("Alert to you" for an owner alert). */
  emailName: string;
  /** True when this step alerts the owner instead of emailing the customer. */
  isOwnerAlert: boolean;
  sendAt: string; // ISO 8601 UTC
}

export interface ComingUp {
  /** The business's IANA time zone: send times are shown in it. */
  timezone: string;
  items: ComingUpItem[];
}

export function getComingUp(
  params: { businessId: string; limit?: number },
  opts: RequestOptions = {},
): Promise<{ data: ComingUp }> {
  return apiClient("/v1/dashboard/coming-up", { ...opts, params });
}
