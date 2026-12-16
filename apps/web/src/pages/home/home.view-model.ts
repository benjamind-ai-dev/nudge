import { useMemo } from "react";
import { useUser } from "@clerk/clerk-react";
import { useActiveBusinessId } from "../../lib/hooks/use-active-business-id";
import { useNow } from "../../lib/hooks/use-now";
import { formatCents } from "../../lib/format";
import { useInvoiceBuckets } from "../../queries/use-invoices";
import { useComingUp, useDashboardSummary, useRecentWins } from "../../queries/use-dashboard";
import type { ComingUpItem, RecentWinItem } from "../../api/dashboard.api";
import type { InvoiceBucketTotals } from "../../api/invoices.api";

const COMING_UP_ROWS = 10;
/** Ask for one extra so the page can say when more are scheduled. */
const COMING_UP_LIMIT = COMING_UP_ROWS + 1;
/** Enough recent payments to fill the 3 rows even when older ones are filtered out. */
const WINS_LIMIT = 10;
const PAID_ROWS = 3;
/** A send this close (or already due) is shown as "Now": the worker sends within a minute. */
const NOW_WINDOW_MS = 60_000;

export interface OwedPart {
  key: "followingUp" | "notFollowedUp" | "notDue";
  label: string;
  cents: number;
  amountLabel: string;
  /** The part nobody is chasing: shown in the money-owed colour. */
  isProblem: boolean;
}

export interface ComingUpRow {
  id: string;
  title: string;
  invoiceLabel: string | null;
  whenLabel: string;
}

export interface PaidRow {
  id: string;
  customerName: string;
  amountLabel: string;
}

interface SectionState {
  isLoading: boolean;
  isError: boolean;
  onRetry: () => void;
}

// Order matches the prototype bar: chased, not chased (the problem), not due.
const OWED_PARTS: { key: OwedPart["key"]; label: string; isProblem: boolean }[] = [
  { key: "followingUp", label: "Nudge is following up", isProblem: false },
  { key: "notFollowedUp", label: "Overdue, not followed up", isProblem: true },
  { key: "notDue", label: "Not due yet", isProblem: false },
];

/** Calendar fields of `date` in `timeZone`. */
function zonedParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const get = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? "";
  return {
    dayKey: `${get("year")}-${get("month")}-${get("day")}`,
    monthKey: `${get("year")}-${get("month")}`,
    weekday: get("weekday"),
    hour: Number(get("hour")),
    time: `${Number(get("hour"))}:${get("minute")}`,
  };
}

/** The calendar day after `dayKey` ("YYYY-MM-DD"), safe across daylight-saving changes. */
function nextDayKey(dayKey: string): string {
  const [y, m, d] = dayKey.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/** "Now", "Today 14:00", "Tomorrow 9:00" or "Sat 9:30", in the business's time zone. */
export function describeSendTime(sendAt: Date, now: Date, timeZone: string): string {
  if (sendAt.getTime() - now.getTime() <= NOW_WINDOW_MS) return "Now";
  const send = zonedParts(sendAt, timeZone);
  const today = zonedParts(now, timeZone);
  if (send.dayKey === today.dayKey) return `Today ${send.time}`;
  if (send.dayKey === nextDayKey(today.dayKey)) return `Tomorrow ${send.time}`;
  // The window is 7 days, so today's weekday can only mean next week.
  if (send.weekday === today.weekday) return `Next ${send.weekday} ${send.time}`;
  return `${send.weekday} ${send.time}`;
}

function greetingFor(hour: number): string {
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

function toOwedParts(buckets: InvoiceBucketTotals | undefined): OwedPart[] {
  return OWED_PARTS.map((part) => {
    const cents = buckets?.[part.key].totalCents ?? 0;
    // Cents, not whole dollars, so the parts always add up to the total shown.
    return { ...part, cents, amountLabel: formatCents(cents), isProblem: part.isProblem && cents > 0 };
  });
}

function toComingUpRow(item: ComingUpItem, now: Date, timeZone: string): ComingUpRow {
  return {
    id: item.runId,
    title: item.isOwnerAlert
      ? `Reminder to you: call ${item.customerName}`
      : `${item.emailName} → ${item.customerName}`,
    invoiceLabel: item.invoiceNumber,
    whenLabel: describeSendTime(new Date(item.sendAt), now, timeZone),
  };
}

function toPaidRows(wins: RecentWinItem[], now: Date, timeZone: string): PaidRow[] {
  const thisMonth = zonedParts(now, timeZone).monthKey;
  return wins
    .filter((w) => zonedParts(new Date(w.paidAt), timeZone).monthKey === thisMonth)
    .slice(0, PAID_ROWS)
    .map((w) => ({ id: w.id, customerName: w.customerName, amountLabel: formatCents(w.amountCents) }));
}

export function useHomeViewModel() {
  const { user } = useUser();
  const { businessId, timezone, isLoading: businessLoading } = useActiveBusinessId();
  // Without a business the queries are disabled and report "not loading": show skeletons, not empty states.
  const waitingForBusiness = businessLoading || !businessId;
  const now = useNow();
  // Until the business resolves, fall back to the browser's zone for labels.
  const timeZone = timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;

  const bucketsQuery = useInvoiceBuckets(businessId);
  const comingUpQuery = useComingUp(businessId, COMING_UP_LIMIT);
  const summaryQuery = useDashboardSummary(businessId);
  const winsQuery = useRecentWins(businessId, WINS_LIMIT);

  const greeting = useMemo(() => {
    const base = greetingFor(zonedParts(now, timeZone).hour);
    const name = user?.firstName?.trim();
    // Names come as typed at sign-up ("benjamin"): show the first letter capitalised.
    if (!name) return base;
    const [first = "", ...rest] = name; // by code point, so no character is split
    return `${base}, ${first.toLocaleUpperCase("en")}${rest.join("")}`;
  }, [now, timeZone, user?.firstName]);

  const owed = useMemo(() => {
    const parts = toOwedParts(bucketsQuery.data);
    const totalCents = parts.reduce((sum, p) => sum + p.cents, 0);
    return { parts, totalLabel: formatCents(totalCents), isEmpty: totalCents === 0 };
  }, [bucketsQuery.data]);

  const comingUpRows = useMemo(() => {
    const data = comingUpQuery.data;
    if (!data) return [];
    // The API returns the business's zone with the list; prefer it.
    return data.items
      .slice(0, COMING_UP_ROWS)
      .map((item) => toComingUpRow(item, now, data.timezone || timeZone));
  }, [comingUpQuery.data, now, timeZone]);

  const paidRows = useMemo(
    () => toPaidRows(winsQuery.data ?? [], now, timeZone),
    [winsQuery.data, now, timeZone],
  );

  const section = (q: { isLoading: boolean; isError: boolean; refetch: () => unknown }): SectionState => ({
    isLoading: waitingForBusiness || q.isLoading,
    isError: q.isError,
    onRetry: () => void q.refetch(),
  });

  return {
    greeting,
    owed: { ...owed, ...section(bucketsQuery) },
    comingUp: {
      rows: comingUpRows,
      hasMore: (comingUpQuery.data?.items.length ?? 0) > COMING_UP_ROWS,
      ...section(comingUpQuery),
    },
    paid: {
      totalLabel: formatCents(summaryQuery.data?.recoveredThisMonth.totalCents ?? 0),
      rows: paidRows,
      isLoading: waitingForBusiness || summaryQuery.isLoading || winsQuery.isLoading,
      isError: summaryQuery.isError || winsQuery.isError,
      onRetry: () => {
        void summaryQuery.refetch();
        void winsQuery.refetch();
      },
    },
  };
}
