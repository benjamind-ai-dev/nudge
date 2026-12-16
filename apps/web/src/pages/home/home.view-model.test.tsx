import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi, beforeEach } from "vitest";
import { describePastTime, describeSendTime, useHomeViewModel } from "./home.view-model";
import type {
  ComingUp,
  ComingUpItem,
  DashboardSummary,
  NeedsYou,
  NeedsYouItem,
  RecentWinItem,
} from "../../api/dashboard.api";
import { ApiError } from "../../api/client";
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
let needsYou: QueryState<NeedsYou>;
let markHandled: { mutateAsync: ReturnType<typeof vi.fn>; isPending: boolean };
let authorize: { mutateAsync: ReturnType<typeof vi.fn>; isPending: boolean };

vi.mock("../../queries/use-invoices", () => ({ useInvoiceBuckets: () => buckets }));
vi.mock("../../queries/use-dashboard", () => ({
  useComingUp: () => comingUp,
  useDashboardSummary: () => summary,
  useRecentWins: () => wins,
  useNeedsYou: () => needsYou,
  useMarkNeedsYouHandled: () => markHandled,
}));
vi.mock("../../queries/use-connections", () => ({ useAuthorizeConnection: () => authorize }));
let activeBusiness: { businessId: string; timezone: string; isLoading: boolean; provider: "quickbooks" | "xero" | "" };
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
  activeBusiness = { businessId: "biz-1", timezone: TZ, isLoading: false, provider: "quickbooks" };
  needsYou = ok({ items: [], total: 0, isNewAccount: false });
  markHandled = { mutateAsync: vi.fn().mockResolvedValue(undefined), isPending: false };
  authorize = { mutateAsync: vi.fn().mockRejectedValue(new ApiError("no", 500)), isPending: false };
  buckets = ok(makeBuckets());
  comingUp = ok({ timezone: TZ, items: [] });
  summary = ok(makeSummary(625_000));
  wins = ok([]);
});

describe("describePastTime", () => {
  it("says today, yesterday, a date this year, and adds the year for an older one", () => {
    expect(describePastTime(new Date("2026-12-16T13:42:00Z"), NOW, TZ)).toBe("Today 8:42");
    // A reply stamped just after the browser's midnight (clock skew) is still today.
    expect(describePastTime(new Date("2026-12-17T05:01:00Z"), NOW, TZ)).toMatch(/^Today /);
    expect(describePastTime(new Date("2026-12-15T21:05:00Z"), NOW, TZ)).toBe("Yesterday 16:05");
    expect(describePastTime(new Date("2026-12-14T15:00:00Z"), NOW, TZ)).toBe("Mon 14 Dec");
    expect(describePastTime(new Date("2025-12-14T15:00:00Z"), NOW, TZ)).toBe("Sun 14 Dec 2025");
  });
});

describe("useHomeViewModel", () => {
  it("greets the owner by the time of day in the business's time zone", () => {
    const { result } = renderHook(() => useHomeViewModel());
    expect(result.current.greeting).toBe("Good morning, Sandra");
  });

  it("shows every section loading, not empty, until the business is known", () => {
    // Queries are disabled without a business id: they report no data and not loading.
    activeBusiness = { businessId: "", timezone: "", isLoading: true, provider: "" };
    const idle = <T,>(): QueryState<T> => ({ data: undefined, isLoading: false, isError: false, refetch: vi.fn() });
    buckets = idle();
    comingUp = idle();
    summary = idle();
    wins = idle();
    needsYou = idle();
    const { result } = renderHook(() => useHomeViewModel());
    expect(result.current.needsYou.isLoading).toBe(true);
    expect(result.current.needsYou.isCaughtUp).toBe(false);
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

  describe("Needs you", () => {
    const reply: NeedsYouItem = {
      type: "reply",
      id: "msg-reply",
      invoiceId: "inv-1029",
      invoiceNumber: "INV-1029",
      customerName: "Acme Co",
      customerEmail: "ap@acme.test",
      replyText: "Hi, thanks for the reminder.\nWe'll pay on Friday.\nSarah",
      repliedAt: "2026-12-16T13:42:00.000Z",
    };
    const call: NeedsYouItem = {
      type: "call",
      id: "msg-alert",
      invoiceId: "inv-1042",
      invoiceNumber: "INV-1042",
      customerName: "Kite Studio",
      balanceDueCents: 420_000,
      alertedAt: "2026-12-15T14:00:00.000Z",
    };
    const all: NeedsYouItem[] = [
      { type: "disconnected", id: "disconnected:c1", provider: "quickbooks" },
      reply,
      { type: "overdue", id: "overdue", count: 3, totalCents: 932_000, oldestDaysOverdue: 21 },
      {
        type: "email_problem",
        id: "email_problem:cust-bolt",
        customerId: "cust-bolt",
        customerName: "Bolt Inc",
        email: "ap@bolt.io",
        problem: "bounced",
        at: "2026-12-15T10:00:00.000Z",
      },
      call,
      { type: "disputed", id: "disputed:inv-1051", invoiceId: "inv-1051", invoiceNumber: "INV-1051", customerName: "Harbor Foods", balanceDueCents: 150_000 },
    ];

    it("lists each kind in the API's order, with what to do about it", () => {
      needsYou = ok({ items: all, total: 6, isNewAccount: false });
      const { result } = renderHook(() => useHomeViewModel());
      const rows = result.current.needsYou.rows;

      expect(result.current.needsYou.count).toBe(6);
      expect(rows.map((r) => [r.tag, r.title])).toEqual([
        ["DISCONNECTED", "QuickBooks is disconnected"],
        ["REPLY", "Acme Co replied"],
        ["OVERDUE", "3 invoices aren't being followed up"],
        ["BOUNCED", "Email to Bolt Inc bounced"],
        ["CALL", "Time to call Kite Studio"],
        ["DISPUTED", "Harbor Foods disputed INV-1051"],
      ]);
      expect(rows[1].detail).toBe("\u201cHi, thanks for the reminder.\u201d");
      expect(rows[2]).toMatchObject({ amountLabel: "$9,320.00", detail: "oldest 21 days late" });
      expect(rows[4]).toMatchObject({ amountLabel: "$4,200.00", detail: "INV-1042 · still unpaid" });
      expect(rows.map((r) => r.action)).toEqual([
        { kind: "reconnect", label: "Reconnect" },
        { kind: "open_reply", label: "Read" },
        { kind: "link", label: "Start follow-ups", to: "/get-paid" },
        { kind: "external", label: "Fix in QuickBooks", href: "https://qbo.intuit.com/app/customers" },
        { kind: "handle", label: "Mark called" },
        null,
      ]);
    });

    it("says when a customer marked the email as spam, and links to Xero for a Xero business", () => {
      activeBusiness.provider = "xero";
      needsYou = ok({
        items: [{ type: "email_problem", id: "email_problem:c", customerId: "c", customerName: "Bolt Inc", email: "ap@bolt.io", problem: "complained", at: "2026-12-15T10:00:00.000Z" }],
        total: 1,
        isNewAccount: false,
      });
      const { result } = renderHook(() => useHomeViewModel());
      expect(result.current.needsYou.rows[0]).toMatchObject({
        tag: "MARKED SPAM",
        title: "Bolt Inc marked your email as spam",
        action: { kind: "external", label: "Fix in Xero", href: "https://go.xero.com/Contacts/" },
      });
    });

    it("says how many more need you when the list is longer than shown", () => {
      needsYou = ok({ items: [reply], total: 26, isNewAccount: false });
      const { result } = renderHook(() => useHomeViewModel());
      expect(result.current.needsYou.count).toBe(26);
      expect(result.current.needsYou.moreCount).toBe(25);
    });

    it("is all caught up when nothing needs the owner, and says what Nudge is doing", () => {
      const { result } = renderHook(() => useHomeViewModel());
      expect(result.current.needsYou.isCaughtUp).toBe(true);
      expect(result.current.needsYou.caughtUpText).toBe("Nudge is following up on 8 invoices. Nothing needs you right now.");

      buckets = ok(makeBuckets({ followingUp: { totalCents: 0, count: 0 } }));
      const quiet = renderHook(() => useHomeViewModel());
      expect(quiet.result.current.needsYou.caughtUpText).toBe("Nothing needs you right now.");
    });

    it("keeps the rows when a background refresh fails (error only when nothing loaded)", () => {
      needsYou = { ...ok({ items: [reply], total: 1, isNewAccount: false }), isError: true };
      const { result } = renderHook(() => useHomeViewModel());
      expect(result.current.needsYou.isError).toBe(false);
      expect(result.current.needsYou.rows).toHaveLength(1);
    });

    it("is not 'caught up' while loading or after an error", () => {
      needsYou = { data: undefined, isLoading: true, isError: false, refetch: vi.fn() };
      expect(renderHook(() => useHomeViewModel()).result.current.needsYou.isCaughtUp).toBe(false);
      needsYou = { data: undefined, isLoading: false, isError: true, refetch: vi.fn() };
      const { result } = renderHook(() => useHomeViewModel());
      expect(result.current.needsYou.isCaughtUp).toBe(false);
      expect(result.current.needsYou.isError).toBe(true);
    });

    it("shows the day-one checklist instead, for an account that never started a follow-up", () => {
      needsYou = ok({ items: [], total: 0, isNewAccount: true });
      const { result } = renderHook(() => useHomeViewModel());
      expect(result.current.greeting).toBe("Welcome to Nudge");
      expect(result.current.dayOne).toEqual({
        show: true,
        connected: true,
        doneCount: 1,
        connectedTitle: "Connect QuickBooks",
        connectedDetail: "17 open invoices imported",
      });
      expect(result.current.needsYou.isCaughtUp).toBe(false);
      expect(result.current.needsYou.show).toBe(false);
    });

    it("still lists what needs a brand-new account below the checklist (it usually has overdue invoices)", () => {
      needsYou = ok({ items: [all[2]], total: 1, isNewAccount: true });
      const { result } = renderHook(() => useHomeViewModel());
      expect(result.current.dayOne.show).toBe(true);
      expect(result.current.needsYou.show).toBe(true);
      expect(result.current.needsYou.rows.map((r) => r.tag)).toEqual(["OVERDUE"]);
    });

    it("always shows the list for an account past day one", () => {
      expect(renderHook(() => useHomeViewModel()).result.current.needsYou.show).toBe(true);
    });

    it("drops a row's error note once that row leaves the list", async () => {
      needsYou = ok({ items: [all[0], all[4]], total: 2, isNewAccount: false });
      const { result, rerender } = renderHook(() => useHomeViewModel());
      await act(() => result.current.needsYou.onReconnect());
      expect(result.current.needsYou.actionError).toBe("Couldn't start reconnecting. Try again.");
      needsYou = ok({ items: [all[4]], total: 1, isNewAccount: false }); // reconnected elsewhere
      rerender();
      expect(result.current.needsYou.actionError).toBeNull();
    });

    it("doesn't tick 'Connect' on day one while the connection is down", () => {
      needsYou = ok({ items: [all[0]], total: 1, isNewAccount: true });
      const { result } = renderHook(() => useHomeViewModel());
      expect(result.current.dayOne).toMatchObject({ connected: false, doneCount: 0 });
    });

    it("reconnects by starting the provider's sign-in for this business", async () => {
      needsYou = ok({ items: [all[0]], total: 1, isNewAccount: false });
      const { result } = renderHook(() => useHomeViewModel());
      await act(() => result.current.needsYou.onReconnect());
      expect(authorize.mutateAsync).toHaveBeenCalledWith({ businessId: "biz-1", provider: "quickbooks" });
      // The mock refuses: the owner is told, not left wondering.
      expect(result.current.needsYou.actionError).toBe("Couldn't start reconnecting. Try again.");
    });

    describe("reading a reply", () => {
      it("opens the reply with who it went to, when, the full text and an email link", () => {
        needsYou = ok({ items: [reply], total: 1, isNewAccount: false });
        const { result } = renderHook(() => useHomeViewModel());
        act(() => result.current.needsYou.onOpenReply("msg-reply"));

        expect(result.current.replySheet).toMatchObject({
          isOpen: true,
          title: "Reply · Acme Co · INV-1029",
          meta: "To your email to ap@acme.test · Today 8:42",
          text: reply.replyText,
          stoppedNote: "Nudge stopped the follow-up for Acme Co when they replied.",
          mailto: "mailto:ap@acme.test?subject=Re%3A%20Invoice%20INV-1029",
          note: null,
        });
      });

      it("marks it handled with the reply time it showed, then closes", async () => {
        needsYou = ok({ items: [reply], total: 1, isNewAccount: false });
        const { result } = renderHook(() => useHomeViewModel());
        act(() => result.current.needsYou.onOpenReply("msg-reply"));
        await act(() => result.current.replySheet.onMarkHandled());

        expect(markHandled.mutateAsync).toHaveBeenCalledWith({
          businessId: "biz-1",
          messageId: "msg-reply",
          seenAt: reply.repliedAt,
        });
        expect(result.current.replySheet.isOpen).toBe(false);
      });

      it("stays open and says so when a newer reply came in (409)", async () => {
        needsYou = ok({ items: [reply], total: 1, isNewAccount: false });
        markHandled.mutateAsync.mockRejectedValueOnce(new ApiError("changed", 409));
        const { result } = renderHook(() => useHomeViewModel());
        act(() => result.current.needsYou.onOpenReply("msg-reply"));
        await act(() => result.current.replySheet.onMarkHandled());

        expect(result.current.replySheet.isOpen).toBe(true);
        expect(result.current.replySheet.note).toBe("Something new came in. Read it before marking it handled.");
      });

      it("moves to the newer reply when it came in on another email of the same invoice", async () => {
        needsYou = ok({ items: [reply], total: 1, isNewAccount: false });
        markHandled.mutateAsync.mockRejectedValueOnce(new ApiError("changed", 409));
        const { result, rerender } = renderHook(() => useHomeViewModel());
        act(() => result.current.needsYou.onOpenReply("msg-reply"));
        await act(() => result.current.replySheet.onMarkHandled());

        // The refreshed list now shows the invoice's newer reply, on another message.
        const newer = { ...reply, id: "msg-newer", replyText: "Actually Monday", repliedAt: "2026-12-16T14:30:00.000Z" };
        needsYou = ok({ items: [newer], total: 1, isNewAccount: false });
        rerender();

        expect(result.current.replySheet).toMatchObject({
          isOpen: true,
          text: "Actually Monday",
          note: "Something new came in. Read it before marking it handled.",
        });
        // The first click after the text changed only confirms it was seen; the next one sends.
        await act(() => result.current.replySheet.onMarkHandled());
        expect(markHandled.mutateAsync).toHaveBeenCalledTimes(1);
        await act(() => result.current.replySheet.onMarkHandled());
        expect(markHandled.mutateAsync).toHaveBeenLastCalledWith({
          businessId: "biz-1",
          messageId: "msg-newer",
          seenAt: newer.repliedAt,
        });
      });

      it("says so when the minute's refresh swaps in a newer reply while the sheet is open", () => {
        needsYou = ok({ items: [reply], total: 1, isNewAccount: false });
        const { result, rerender } = renderHook(() => useHomeViewModel());
        act(() => result.current.needsYou.onOpenReply("msg-reply"));
        expect(result.current.replySheet.note).toBeNull();

        needsYou = ok({ items: [{ ...reply, id: "msg-newer", replyText: "Actually Monday" }], total: 1, isNewAccount: false });
        rerender();
        expect(result.current.replySheet).toMatchObject({
          text: "Actually Monday",
          note: "Something new came in. Read it before marking it handled.",
        });
      });

      it("never clears a newer reply on the same email that came in while the sheet was open", async () => {
        needsYou = ok({ items: [reply], total: 1, isNewAccount: false });
        const { result, rerender } = renderHook(() => useHomeViewModel());
        act(() => result.current.needsYou.onOpenReply("msg-reply"));

        // Same message, newer reply: the id stays, the text and time move.
        const again = { ...reply, replyText: "Actually Monday", repliedAt: "2026-12-16T14:50:00.000Z" };
        needsYou = ok({ items: [again], total: 1, isNewAccount: false });
        rerender();
        expect(result.current.replySheet.note).toBe("Something new came in. Read it before marking it handled.");

        await act(() => result.current.replySheet.onMarkHandled());
        expect(markHandled.mutateAsync).not.toHaveBeenCalled();
        expect(result.current.replySheet.note).toBe("Updated. Click Mark handled again to clear it.");
        await act(() => result.current.replySheet.onMarkHandled());
        expect(markHandled.mutateAsync).toHaveBeenCalledWith({
          businessId: "biz-1",
          messageId: "msg-reply",
          seenAt: again.repliedAt,
        });
      });

      it("stays open when newer rows push the open reply past the first 20", () => {
        needsYou = ok({ items: [reply], total: 1, isNewAccount: false });
        const { result, rerender } = renderHook(() => useHomeViewModel());
        act(() => result.current.needsYou.onOpenReply("msg-reply"));

        // The list is cut at 20 and the reply is now row 21: still needs the owner.
        const others = Array.from({ length: 20 }, (_, i) => ({ ...all[5], id: `d-${i}`, invoiceId: `inv-d-${i}` }));
        needsYou = ok({ items: others, total: 21, isNewAccount: false });
        rerender();
        expect(result.current.replySheet).toMatchObject({ isOpen: true, text: reply.replyText, note: null });
      });

      it("closes and says the list was refreshed when a reply past the first 20 changed (409)", async () => {
        needsYou = ok({ items: [reply], total: 1, isNewAccount: false });
        markHandled.mutateAsync.mockRejectedValueOnce(new ApiError("changed", 409));
        const { result, rerender } = renderHook(() => useHomeViewModel());
        act(() => result.current.needsYou.onOpenReply("msg-reply"));
        const others = Array.from({ length: 20 }, (_, i) => ({ ...all[5], id: `d-${i}`, invoiceId: `inv-d-${i}` }));
        needsYou = ok({ items: others, total: 21, isNewAccount: false });
        rerender();

        // The sheet shows a kept copy; it can't load the newer text, so it hands back to the list.
        await act(() => result.current.replySheet.onMarkHandled());
        expect(result.current.replySheet.isOpen).toBe(false);
        expect(result.current.needsYou.actionError).toBe("Something new came in, so the list was refreshed.");
      });

      it("doesn't reopen by itself after the open reply left the list", () => {
        needsYou = ok({ items: [reply], total: 1, isNewAccount: false });
        const { result, rerender } = renderHook(() => useHomeViewModel());
        act(() => result.current.needsYou.onOpenReply("msg-reply"));

        needsYou = ok({ items: [], total: 0, isNewAccount: false }); // handled elsewhere
        rerender();
        expect(result.current.replySheet.isOpen).toBe(false);

        needsYou = ok({ items: [{ ...reply, id: "msg-later" }], total: 1, isNewAccount: false });
        rerender();
        expect(result.current.replySheet.isOpen).toBe(false);
      });

      it("closes when the reply was already handled elsewhere (404), instead of 'Try again'", async () => {
        needsYou = ok({ items: [reply], total: 1, isNewAccount: false });
        markHandled.mutateAsync.mockRejectedValueOnce(new ApiError("gone", 404));
        const { result } = renderHook(() => useHomeViewModel());
        act(() => result.current.needsYou.onOpenReply("msg-reply"));
        await act(() => result.current.replySheet.onMarkHandled());
        expect(result.current.replySheet.isOpen).toBe(false);
      });

      it("cuts a long first line by whole characters, never through an emoji", () => {
        const long = `${"a".repeat(78)}😀😀 tail`;
        needsYou = ok({ items: [{ ...reply, replyText: long }], total: 1, isNewAccount: false });
        const { result } = renderHook(() => useHomeViewModel());
        expect(result.current.needsYou.rows[0].detail).toBe(`\u201c${"a".repeat(78)}😀…\u201d`);
      });

      it("encodes the address in the email link, and leaves 'Invoice' out without a number", () => {
        needsYou = ok({
          items: [{ ...reply, customerEmail: "ap#billing@acme.test", invoiceNumber: null }],
          total: 1,
          isNewAccount: false,
        });
        const { result } = renderHook(() => useHomeViewModel());
        act(() => result.current.needsYou.onOpenReply("msg-reply"));
        expect(result.current.replySheet.mailto).toBe("mailto:ap%23billing@acme.test");
      });

      it("shows an error and stays open when marking fails for another reason", async () => {
        needsYou = ok({ items: [reply], total: 1, isNewAccount: false });
        markHandled.mutateAsync.mockRejectedValueOnce(new ApiError("boom", 500));
        const { result } = renderHook(() => useHomeViewModel());
        act(() => result.current.needsYou.onOpenReply("msg-reply"));
        await act(() => result.current.replySheet.onMarkHandled());

        expect(result.current.replySheet.isOpen).toBe(true);
        expect(result.current.replySheet.note).toBe("Couldn't mark it handled. Try again.");
      });

      it("closes even while saving; a late answer never lands on the reply opened next", async () => {
        const other = { ...reply, id: "msg-other", invoiceId: "inv-other", replyText: "Other" };
        needsYou = ok({ items: [reply, other], total: 2, isNewAccount: false });
        let fail!: (e: unknown) => void;
        markHandled.mutateAsync.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)));
        const { result } = renderHook(() => useHomeViewModel());
        act(() => result.current.needsYou.onOpenReply("msg-reply"));
        let saving!: Promise<void>;
        act(() => {
          saving = result.current.replySheet.onMarkHandled();
        });
        act(() => result.current.replySheet.onClose());
        expect(result.current.replySheet.isOpen).toBe(false);

        act(() => result.current.needsYou.onOpenReply("msg-other"));
        await act(async () => {
          fail(new ApiError("boom", 500));
          await saving;
        });
        expect(result.current.replySheet).toMatchObject({ isOpen: true, text: "Other", note: null });
      });

      it("treats a reply of only blank space as no text", () => {
        needsYou = ok({ items: [{ ...reply, replyText: "\n\n  " }], total: 1, isNewAccount: false });
        const { result } = renderHook(() => useHomeViewModel());
        act(() => result.current.needsYou.onOpenReply("msg-reply"));
        expect(result.current.replySheet.text).toBe("");
      });

      it("closes without saving", () => {
        needsYou = ok({ items: [reply], total: 1, isNewAccount: false });
        const { result } = renderHook(() => useHomeViewModel());
        act(() => result.current.needsYou.onOpenReply("msg-reply"));
        act(() => result.current.replySheet.onClose());
        expect(result.current.replySheet.isOpen).toBe(false);
        expect(markHandled.mutateAsync).not.toHaveBeenCalled();
      });
    });

    it("marks a call handled from its row, with the alert time it showed", async () => {
      needsYou = ok({ items: [call], total: 1, isNewAccount: false });
      const { result } = renderHook(() => useHomeViewModel());
      await act(() => result.current.needsYou.onHandle("msg-alert"));

      expect(markHandled.mutateAsync).toHaveBeenCalledWith({
        businessId: "biz-1",
        messageId: "msg-alert",
        seenAt: call.alertedAt,
      });
      expect(result.current.needsYou.actionError).toBeNull();
    });

    it("says so when a newer alert came in on that invoice (409)", async () => {
      needsYou = ok({ items: [call], total: 1, isNewAccount: false });
      markHandled.mutateAsync.mockRejectedValueOnce(new ApiError("changed", 409));
      const { result } = renderHook(() => useHomeViewModel());
      await act(() => result.current.needsYou.onHandle("msg-alert"));
      expect(result.current.needsYou.actionError).toBe("Something new came in, so the list was refreshed.");
    });
  });
});
