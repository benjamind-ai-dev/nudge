import { renderHook } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { describeSendTime, useHomeViewModel } from "./home.view-model";
import type { ComingUp, ComingUpItem, DashboardSummary, RecentWinItem } from "../../api/dashboard.api";
import type { InvoiceBucketTotals } from "../../api/invoices.api";

// Wed 16 Dec 2026, 10:00 in New York (15:00 UTC).
const NOW = new Date("2026-12-16T15:00:00Z");
const TZ = "America/New_York";

interface QueryState<T> {
  data: T | undefined;
  isLoading: boolean;
  isError: boolean;
  refetch: () => void;
}

function ok<T>(data: T): QueryState<T> {
  return { data, isLoading: false, isError: false, refetch: vi.fn() };
}

let buckets: QueryState<InvoiceBucketTotals>;
let comingUp: QueryState<ComingUp>;
let summary: QueryState<DashboardSummary>;
let wins: QueryState<RecentWinItem[]>;

vi.mock("../../queries/use-invoices", () => ({ useInvoiceBuckets: () => buckets }));
vi.mock("../../queries/use-dashboard", () => ({
  useComingUp: () => comingUp,
  useDashboardSummary: () => summary,
  useRecentWins: () => wins,
}));
let activeBusiness: { businessId: string; timezone: string; isLoading: boolean };
vi.mock("../../lib/hooks/use-active-business-id", () => ({
  useActiveBusinessId: () => activeBusiness,
}));
vi.mock("../../lib/hooks/use-now", () => ({ useNow: () => NOW }));
let firstName: string | null = "Sandra";
vi.mock("@clerk/clerk-react", () => ({ useUser: () => ({ user: { firstName } }) }));

function makeBuckets(over: Partial<InvoiceBucketTotals> = {}): InvoiceBucketTotals {
  return {
    notDue: { totalCents: 1_446_000, count: 6 },
    followingUp: { totalCents: 1_840_000, count: 8 },
    notFollowedUp: { totalCents: 932_000, count: 3, oldestDaysOverdue: 21 },
    paid: { totalCents: 625_000, count: 4 },
    ...over,
  };
}

function makeItem(over: Partial<ComingUpItem> = {}): ComingUpItem {
  return {
    runId: "run-1",
    invoiceId: "inv-1",
    invoiceNumber: "INV-1037",
    customerName: "Delta LLC",
    emailName: "Second reminder",
    isOwnerAlert: false,
    sendAt: "2026-12-17T14:00:00.000Z",
    ...over,
  };
}

function makeSummary(recoveredCents: number): DashboardSummary {
  const zero = { totalCents: 0, count: 0 };
  return {
    outstanding: { totalCents: 4_218_000, count: 17 },
    recoveredThisMonth: { totalCents: recoveredCents, pctChangeVsLastMonth: 0 },
    avgDaysToPay: { currentDays: 0, previousDays: 0 },
    activeSequences: { count: 0 },
    aging: { current: zero, days1to30: zero, days31to60: zero, days61to90: zero, days90plus: zero },
  };
}

function makeWin(id: string, customerName: string, amountCents: number, paidAt: string): RecentWinItem {
  return { id, invoiceId: `inv-${id}`, invoiceNumber: null, customerId: "c", customerName, amountCents, paidAt };
}

beforeEach(() => {
  firstName = "Sandra";
  activeBusiness = { businessId: "biz-1", timezone: TZ, isLoading: false };
  buckets = ok(makeBuckets());
  comingUp = ok({ timezone: TZ, items: [] });
  summary = ok(makeSummary(625_000));
  wins = ok([]);
});

describe("useHomeViewModel", () => {
  it("greets the owner by the time of day in the business's time zone", () => {
    const { result } = renderHook(() => useHomeViewModel());
    expect(result.current.greeting).toBe("Good morning, Sandra");
  });

  it("shows every section loading, not empty, until the business is known", () => {
    // Queries are disabled without a business id: they report no data and not loading.
    activeBusiness = { businessId: "", timezone: "", isLoading: true };
    const idle = <T,>(): QueryState<T> => ({ data: undefined, isLoading: false, isError: false, refetch: vi.fn() });
    buckets = idle();
    comingUp = idle();
    summary = idle();
    wins = idle();
    const { result } = renderHook(() => useHomeViewModel());
    expect(result.current.owed.isLoading).toBe(true);
    expect(result.current.comingUp.isLoading).toBe(true);
    expect(result.current.paid.isLoading).toBe(true);
  });

  it("capitalises the first name as typed at sign-up, and greets without one", () => {
    firstName = "benjamin";
    expect(renderHook(() => useHomeViewModel()).result.current.greeting).toBe("Good morning, Benjamin");
    firstName = null;
    expect(renderHook(() => useHomeViewModel()).result.current.greeting).toBe("Good morning");
  });

  describe("Owed to you", () => {
    it("shows the three buckets in order, adding up to the total, with the unfollowed part as the problem", () => {
      const { result } = renderHook(() => useHomeViewModel());
      const { owed } = result.current;

      expect(owed.totalLabel).toBe("$42,180.00");
      expect(owed.parts).toEqual([
        { key: "followingUp", label: "Nudge is following up", cents: 1_840_000, amountLabel: "$18,400.00", isProblem: false },
        { key: "notFollowedUp", label: "Overdue, not followed up", cents: 932_000, amountLabel: "$9,320.00", isProblem: true },
        { key: "notDue", label: "Not due yet", cents: 1_446_000, amountLabel: "$14,460.00", isProblem: false },
      ]);
      expect(owed.parts.reduce((sum, p) => sum + p.cents, 0)).toBe(4_218_000);
      expect(owed.isEmpty).toBe(false);
    });

    it("is empty when nothing is owed", () => {
      const zero = { totalCents: 0, count: 0 };
      buckets = ok(makeBuckets({ notDue: zero, followingUp: zero, notFollowedUp: { ...zero, oldestDaysOverdue: null } }));
      const { result } = renderHook(() => useHomeViewModel());
      expect(result.current.owed.isEmpty).toBe(true);
      expect(result.current.owed.totalLabel).toBe("$0.00");
    });

    it("shows cents, so the parts always add up to the total and a small balance isn't '$0'", () => {
      const zero = { totalCents: 0, count: 0 };
      buckets = ok(makeBuckets({
        followingUp: { totalCents: 50, count: 1 },
        notFollowedUp: { ...zero, oldestDaysOverdue: null },
        notDue: { totalCents: 50, count: 1 },
      }));
      const { result } = renderHook(() => useHomeViewModel());
      expect(result.current.owed.totalLabel).toBe("$1.00");
      expect(result.current.owed.parts.map((p) => p.amountLabel)).toEqual(["$0.50", "$0.00", "$0.50"]);
      expect(result.current.owed.isEmpty).toBe(false);
    });

    it("only flags 'not followed up' as a problem when there is money in it", () => {
      buckets = ok(makeBuckets({ notFollowedUp: { totalCents: 0, count: 0, oldestDaysOverdue: null } }));
      const { result } = renderHook(() => useHomeViewModel());
      expect(result.current.owed.parts.some((p) => p.isProblem)).toBe(false);
    });

    it("passes loading, error and retry through", () => {
      const refetch = vi.fn();
      buckets = { data: undefined, isLoading: false, isError: true, refetch };
      const { result } = renderHook(() => useHomeViewModel());
      expect(result.current.owed.isError).toBe(true);
      result.current.owed.onRetry();
      expect(refetch).toHaveBeenCalled();
    });
  });

  describe("Coming up this week", () => {
    it("labels each send in the business's time zone", () => {
      comingUp = ok({
        timezone: TZ,
        items: [
          makeItem({ runId: "now", sendAt: "2026-12-16T15:00:30.000Z" }),
          makeItem({ runId: "today", sendAt: "2026-12-16T19:00:00.000Z" }),
          makeItem({ runId: "tomorrow", sendAt: "2026-12-17T14:00:00.000Z" }),
          makeItem({ runId: "sat", sendAt: "2026-12-19T14:30:00.000Z" }),
          // Next Wednesday 9:00 shares today's weekday: say "Next" so it can't read as this morning.
          makeItem({ runId: "nextWed", sendAt: "2026-12-23T14:00:00.000Z" }),
        ],
      });
      const { result } = renderHook(() => useHomeViewModel());
      expect(result.current.comingUp.rows.map((r) => [r.id, r.whenLabel])).toEqual([
        ["now", "Now"],
        ["today", "Today 14:00"],
        ["tomorrow", "Tomorrow 9:00"],
        ["sat", "Sat 9:30"],
        ["nextWed", "Next Wed 9:00"],
      ]);
    });

    it("knows tomorrow across a daylight-saving change", () => {
      // Sat 7 Mar 2026, 23:30 in New York; clocks spring forward that night (a 23-hour Sunday).
      const satNight = new Date("2026-03-08T04:30:00Z");
      expect(describeSendTime(new Date("2026-03-08T13:00:00Z"), satNight, TZ)).toBe("Tomorrow 9:00");
      expect(describeSendTime(new Date("2026-03-09T13:00:00Z"), satNight, TZ)).toBe("Mon 9:00");
      // Sat 31 Oct 2026, 23:30: clocks fall back that night (a 25-hour Sunday).
      const fallBack = new Date("2026-11-01T03:30:00Z");
      expect(describeSendTime(new Date("2026-11-01T14:00:00Z"), fallBack, TZ)).toBe("Tomorrow 9:00");
    });

    it("shows 10 and says when more are scheduled", () => {
      const items = Array.from({ length: 11 }, (_, i) => makeItem({ runId: `r${i}` }));
      comingUp = ok({ timezone: TZ, items });
      const { result } = renderHook(() => useHomeViewModel());
      expect(result.current.comingUp.rows).toHaveLength(10);
      expect(result.current.comingUp.hasMore).toBe(true);

      comingUp = ok({ timezone: TZ, items: items.slice(0, 10) });
      const { result: exact } = renderHook(() => useHomeViewModel());
      expect(exact.current.comingUp.rows).toHaveLength(10);
      expect(exact.current.comingUp.hasMore).toBe(false);
    });

    it("names the email and the customer, and says when it's a reminder to the owner", () => {
      comingUp = ok({
        timezone: TZ,
        items: [
          makeItem({ runId: "a" }),
          makeItem({ runId: "b", emailName: "Alert to you", customerName: "Kite Studio", invoiceNumber: null, isOwnerAlert: true }),
        ],
      });
      const { result } = renderHook(() => useHomeViewModel());
      expect(result.current.comingUp.rows[0]).toMatchObject({
        title: "Second reminder → Delta LLC",
        invoiceLabel: "INV-1037",
      });
      expect(result.current.comingUp.rows[1]).toMatchObject({
        title: "Reminder to you: call Kite Studio",
        invoiceLabel: null,
      });
    });
  });

  describe("Paid this month", () => {
    it("shows this month's total and the latest 3 payments made this month", () => {
      wins = ok([
        makeWin("1", "Northwind", 240_000, "2026-12-15T18:00:00Z"),
        makeWin("2", "Pine & Co", 115_000, "2026-12-10T18:00:00Z"),
        makeWin("3", "Orbit Labs", 98_000, "2026-12-03T18:00:00Z"),
        makeWin("4", "Bolt Inc", 50_000, "2026-12-02T18:00:00Z"),
        // 1 Dec 03:00 UTC is still 30 Nov in New York: last month.
        makeWin("5", "Harbor Foods", 70_000, "2026-12-01T03:00:00Z"),
      ]);
      const { result } = renderHook(() => useHomeViewModel());
      const { paid } = result.current;

      expect(paid.totalLabel).toBe("$6,250.00");
      expect(paid.rows).toEqual([
        { id: "1", customerName: "Northwind", amountLabel: "$2,400.00" },
        { id: "2", customerName: "Pine & Co", amountLabel: "$1,150.00" },
        { id: "3", customerName: "Orbit Labs", amountLabel: "$980.00" },
      ]);
    });

    it("leaves out last month's payments even when nothing was paid this month", () => {
      summary = ok(makeSummary(0));
      wins = ok([makeWin("5", "Harbor Foods", 70_000, "2026-12-01T03:00:00Z")]);
      const { result } = renderHook(() => useHomeViewModel());
      expect(result.current.paid.rows).toEqual([]);
      expect(result.current.paid.totalLabel).toBe("$0.00");
    });
  });
});
