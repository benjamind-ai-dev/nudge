import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useUser } from "@clerk/clerk-react";
import { useActiveBusinessId } from "../../lib/hooks/use-active-business-id";
import { useNow } from "../../lib/hooks/use-now";
import { formatCents } from "../../lib/format";
import { providerCustomersUrl, providerName } from "../../lib/provider";
import { ApiError } from "../../api/client";
import { useInvoiceBuckets } from "../../queries/use-invoices";
import {
  useComingUp,
  useDashboardSummary,
  useMarkNeedsYouHandled,
  useNeedsYou,
  useRecentWins,
} from "../../queries/use-dashboard";
import { useAuthorizeConnection } from "../../queries/use-connections";
import type { ComingUpItem, NeedsYouItem, RecentWinItem } from "../../api/dashboard.api";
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

/** What a "Needs you" row's button does. Null: nothing to click yet. */
export type NeedsYouAction =
  | { kind: "open_reply"; label: string }
  | { kind: "handle"; label: string }
  | { kind: "reconnect"; label: string }
  | { kind: "link"; label: string; to: string }
  | { kind: "external"; label: string; href: string }
  | null;

export interface NeedsYouRow {
  id: string;
  tag: string;
  /** Tag colour: a reply is news, a call is a to-do, the rest are problems. */
  tone: "info" | "neutral" | "problem";
  title: string;
  detail: string | null;
  amountLabel: string | null;
  action: NeedsYouAction;
}

const CHANGED_NOTE = "Something new came in. Read it before marking it handled.";
const CHANGED_ROW_NOTE = "Something new came in, so the list was refreshed.";
const SEEN_NOTE = "Updated. Click Mark handled again to clear it.";
const RECONNECT_FAILED_NOTE = "Couldn't start reconnecting. Try again.";
const FAILED_NOTE = "Couldn't mark it handled. Try again.";
/** Until RD-04 (one-click start), the overdue list is where follow-ups start. */
const START_FOLLOW_UPS_PATH = "/get-paid";
const REPLY_SNIPPET_CHARS = 80;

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

/** "Today 8:42", "Yesterday 16:05", "Mon 14 Dec" or "Sun 14 Dec 2025", in the business's time zone. */
export function describePastTime(at: Date, now: Date, timeZone: string): string {
  const then = zonedParts(at, timeZone);
  const today = zonedParts(now, timeZone);
  // ">=": a time a little ahead of this browser's clock is still today.
  if (then.dayKey >= today.dayKey) return `Today ${then.time}`;
  if (nextDayKey(then.dayKey) === today.dayKey) return `Yesterday ${then.time}`;
  // Replies stay until handled: an old one must not read as this week's.
  const otherYear = then.dayKey.slice(0, 4) !== today.dayKey.slice(0, 4);
  return new Intl.DateTimeFormat("en-GB", {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
    ...(otherYear ? { year: "numeric" } : {}),
  })
    .format(at)
    .replace(",", "");
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** The first line of a reply, short enough for one row. */
function snippet(text: string): string {
  const firstLine = text.split("\n").find((line) => line.trim())?.trim() ?? "";
  // By code point, so an emoji is never cut in half.
  const chars = Array.from(firstLine);
  const short = chars.length > REPLY_SNIPPET_CHARS ? `${chars.slice(0, REPLY_SNIPPET_CHARS - 1).join("")}…` : firstLine;
  return `\u201c${short}\u201d`;
}

function toNeedsYouRow(item: NeedsYouItem, provider: string): NeedsYouRow {
  switch (item.type) {
    case "disconnected":
      return {
        id: item.id,
        tag: "DISCONNECTED",
        tone: "problem",
        title: `${providerName(item.provider)} is disconnected`,
        detail: "Nudge isn't sending follow-ups until you reconnect",
        amountLabel: null,
        action: { kind: "reconnect", label: "Reconnect" },
      };
    case "reply":
      return {
        id: item.id,
        tag: "REPLY",
        tone: "info",
        title: `${item.customerName} replied`,
        detail: item.replyText.trim() ? snippet(item.replyText) : null,
        amountLabel: null,
        action: { kind: "open_reply", label: "Read" },
      };
    case "overdue":
      return {
        id: item.id,
        tag: "OVERDUE",
        tone: "problem",
        title: `${plural(item.count, "invoice isn't", "invoices aren't")} being followed up`,
        detail: `oldest ${plural(item.oldestDaysOverdue, "day", "days")} late`,
        amountLabel: formatCents(item.totalCents),
        action: { kind: "link", label: "Start follow-ups", to: START_FOLLOW_UPS_PATH },
      };
    case "email_problem": {
      const href = providerCustomersUrl(provider);
      return {
        id: item.id,
        tag: item.problem === "bounced" ? "BOUNCED" : "MARKED SPAM",
        tone: "problem",
        title:
          item.problem === "bounced"
            ? `Email to ${item.customerName} bounced`
            : `${item.customerName} marked your email as spam`,
        detail: item.email,
        amountLabel: null,
        action: href ? { kind: "external", label: `Fix in ${providerName(provider)}`, href } : null,
      };
    }
    case "call":
      return {
        id: item.id,
        tag: "CALL",
        tone: "neutral",
        title: `Time to call ${item.customerName}`,
        detail: [item.invoiceNumber, "still unpaid"].filter(Boolean).join(" · "),
        amountLabel: formatCents(item.balanceDueCents),
        action: { kind: "handle", label: "Mark called" },
      };
    case "disputed":
      return {
        id: item.id,
        tag: "DISPUTED",
        tone: "problem",
        title: `${item.customerName} disputed ${item.invoiceNumber ?? "an invoice"}`,
        detail: null,
        amountLabel: formatCents(item.balanceDueCents),
        action: null,
      };
  }
}

type ReplyItem = Extract<NeedsYouItem, { type: "reply" }>;

/** "Reply by email" link; each side of the address encoded, so `#`, `?` or `&` can't break it. */
function mailtoFor(email: string, invoiceNumber: string | null): string {
  const at = email.lastIndexOf("@");
  const address =
    at > 0 ? `${encodeURIComponent(email.slice(0, at))}@${encodeURIComponent(email.slice(at + 1))}` : encodeURIComponent(email);
  return invoiceNumber
    ? `mailto:${address}?subject=${encodeURIComponent(`Re: Invoice ${invoiceNumber}`)}`
    : `mailto:${address}`;
}

/** The time the row showed, sent back with "Mark handled" (the API refuses newer). */
function seenAtOf(item: NeedsYouItem | undefined): string | null {
  if (item?.type === "reply") return item.repliedAt;
  if (item?.type === "call") return item.alertedAt;
  return null;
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
  const { businessId, timezone, provider, isLoading: businessLoading } = useActiveBusinessId();
  // Without a business the queries are disabled and report "not loading": show skeletons, not empty states.
  const waitingForBusiness = businessLoading || !businessId;
  const now = useNow();
  // Until the business resolves, fall back to the browser's zone for labels.
  const timeZone = timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;

  const bucketsQuery = useInvoiceBuckets(businessId);
  const comingUpQuery = useComingUp(businessId, COMING_UP_LIMIT);
  const summaryQuery = useDashboardSummary(businessId);
  const winsQuery = useRecentWins(businessId, WINS_LIMIT);
  const needsYouQuery = useNeedsYou(businessId, { poll: true });
  const markHandled = useMarkNeedsYouHandled();
  const authorize = useAuthorizeConnection();

  // The open reply, and its invoice: when a newer reply on that invoice replaces
  // it in the list (another email of the same invoice), the sheet moves to it.
  // `repliedAt`: the reply time the owner has read; "Mark handled" sends it, so a
  // reply they haven't seen (same email or another) is never cleared.
  // `reply`: what was last shown, kept for when the list is cut at NEEDS_YOU_LIMIT and
  // the reply sits past it (still needs the owner, just not in the first rows).
  const [openReply, setOpenReply] = useState<{
    id: string;
    invoiceId: string;
    repliedAt: string;
    reply: ReplyItem;
  } | null>(null);
  const [replyNote, setReplyNote] = useState<string | null>(null);
  // A note about one row shows only while that row is listed (rowId null: about the list).
  const [rowError, setRowError] = useState<{ text: string; rowId: string | null } | null>(null);

  const items = useMemo(() => needsYouQuery.data?.items ?? [], [needsYouQuery.data]);
  const isNewAccount = needsYouQuery.data?.isNewAccount ?? false;

  const greeting = useMemo(() => {
    if (isNewAccount) return "Welcome to Nudge";
    const base = greetingFor(zonedParts(now, timeZone).hour);
    const name = user?.firstName?.trim();
    // Names come as typed at sign-up ("benjamin"): show the first letter capitalised.
    if (!name) return base;
    const [first = "", ...rest] = name; // by code point, so no character is split
    return `${base}, ${first.toLocaleUpperCase("en")}${rest.join("")}`;
  }, [isNewAccount, now, timeZone, user?.firstName]);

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

  const needsYouRows = useMemo(() => items.map((item) => toNeedsYouRow(item, provider)), [items, provider]);

  /**
   * Marks a reply or call handled with the time the owner saw (default: the row's
   * time in the list): done, changed (409) or failed.
   */
  const handle = useCallback(
    async (messageId: string, seenTime?: string): Promise<"done" | "changed" | "failed"> => {
      const seenAt = seenTime ?? seenAtOf(items.find((item) => item.id === messageId));
      if (!seenAt) {
        // Gone from the list already: show what's there now.
        void needsYouQuery.refetch();
        return "changed";
      }
      try {
        await markHandled.mutateAsync({ businessId, messageId, seenAt });
        return "done";
      } catch (error) {
        // A 409 refreshes the list by itself (the mutation's onSettled).
        if (error instanceof ApiError && error.status === 409) return "changed";
        // 404: already handled elsewhere (or the invoice was paid): it's off the list either way.
        if (error instanceof ApiError && error.status === 404) return "done";
        return "failed";
      }
    },
    [businessId, items, markHandled, needsYouQuery],
  );

  const onOpenReply = useCallback(
    (messageId: string) => {
      const item = items.find((i) => i.id === messageId);
      if (item?.type !== "reply") return;
      setReplyNote(null);
      setOpenReply({ id: item.id, invoiceId: item.invoiceId, repliedAt: item.repliedAt, reply: item });
    },
    [items],
  );
  // Always closable, even mid-save (a request can hang); a late answer checks
  // this and only touches the sheet if it's still on the reply it was for.
  const openReplyIdRef = useRef<string | null>(null);
  useEffect(() => {
    openReplyIdRef.current = openReply?.id ?? null;
  }, [openReply]);
  const onCloseReply = useCallback(() => setOpenReply(null), []);

  // The reply the sheet shows: the one opened, or the newer one that replaced it on that invoice.
  const replyInList = useMemo(
    () => openReply !== null && items.some((i) => i.type === "reply" && i.invoiceId === openReply.invoiceId),
    [items, openReply],
  );
  const shownReply = useMemo(() => {
    if (!openReply) return undefined;
    const replies = items.filter((i): i is ReplyItem => i.type === "reply");
    const live = replies.find((r) => r.id === openReply.id) ?? replies.find((r) => r.invoiceId === openReply.invoiceId);
    // Not in a cut-off list doesn't mean handled: keep what the owner is reading.
    const listIsCut = items.length < (needsYouQuery.data?.total ?? 0);
    return live ?? (listIsCut ? openReply.reply : undefined);
  }, [items, openReply, needsYouQuery.data?.total]);

  // The sheet now shows a reply the owner hadn't read when they opened it.
  const replyChanged =
    shownReply !== undefined &&
    openReply !== null &&
    (shownReply.id !== openReply.id || shownReply.repliedAt !== openReply.repliedAt);

  // The reply left the list (handled elsewhere, invoice paid): forget it, so a
  // later reply on that invoice can't reopen the sheet by itself.
  useEffect(() => {
    if (openReply && !shownReply) setOpenReply(null);
  }, [openReply, shownReply]);

  const onMarkReplyHandled = useCallback(async () => {
    if (!shownReply || !openReply) return;
    if (replyChanged) {
      // First click after the text changed: it has now been seen; the next click sends.
      setOpenReply({
        id: shownReply.id,
        invoiceId: shownReply.invoiceId,
        repliedAt: shownReply.repliedAt,
        reply: shownReply,
      });
      setReplyNote(SEEN_NOTE);
      return;
    }
    setReplyNote(null);
    const savingId = shownReply.id;
    const result = await handle(savingId, openReply.repliedAt);
    // Closed (or moved to another reply) while saving: the answer is the list's business now.
    if (openReplyIdRef.current !== savingId) return;
    if (result === "done") {
      setOpenReply(null);
    } else if (result === "changed" && !replyInList) {
      // A kept copy past the list's cut can't show the newer text: back to the list.
      setOpenReply(null);
      setRowError({ text: CHANGED_ROW_NOTE, rowId: null });
    } else {
      setReplyNote(result === "changed" ? CHANGED_NOTE : FAILED_NOTE);
    }
  }, [handle, openReply, replyChanged, replyInList, shownReply]);

  const onReconnect = useCallback(async () => {
    const row = items.find((i) => i.type === "disconnected");
    const rowProvider = row?.type === "disconnected" ? row.provider : provider;
    if (rowProvider !== "quickbooks" && rowProvider !== "xero") {
      setRowError({ text: RECONNECT_FAILED_NOTE, rowId: row?.id ?? null });
      return;
    }
    setRowError(null);
    try {
      const { oauthUrl } = await authorize.mutateAsync({ businessId, provider: rowProvider });
      window.location.href = oauthUrl;
    } catch {
      setRowError({ text: RECONNECT_FAILED_NOTE, rowId: row?.id ?? null });
    }
  }, [authorize, businessId, items, provider]);

  const onHandleRow = useCallback(
    async (messageId: string) => {
      setRowError(null);
      const result = await handle(messageId);
      if (result !== "done") {
        setRowError({ text: result === "changed" ? CHANGED_ROW_NOTE : FAILED_NOTE, rowId: messageId });
      }
    },
    [handle],
  );

  const replySheet = useMemo(() => {
    const reply = shownReply;
    if (!reply) return null;
    const invoice = reply.invoiceNumber ? ` · ${reply.invoiceNumber}` : "";
    const when = describePastTime(new Date(reply.repliedAt), now, timeZone);
    return {
      title: `Reply · ${reply.customerName}${invoice}`,
      meta: reply.customerEmail ? `To your email to ${reply.customerEmail} · ${when}` : when,
      // Blank space only counts as no text, as in the row's snippet.
      text: reply.replyText.trim() ? reply.replyText : "",
      stoppedNote: `Nudge stopped the follow-up for ${reply.customerName} when they replied.`,
      mailto: reply.customerEmail ? mailtoFor(reply.customerEmail, reply.invoiceNumber) : null,
    };
  }, [shownReply, now, timeZone]);

  const section = (q: { isLoading: boolean; isError: boolean; refetch: () => unknown }): SectionState => ({
    isLoading: waitingForBusiness || q.isLoading,
    isError: q.isError,
    onRetry: () => void q.refetch(),
  });

  const needsYouLoading = waitingForBusiness || needsYouQuery.isLoading;
  // Home polls: one failed refresh keeps the rows it has; the error shows only with nothing loaded.
  const needsYouError = needsYouQuery.isError && !needsYouQuery.data;
  const total = needsYouQuery.data?.total ?? 0;
  const followingUpCount = bucketsQuery.data?.followingUp.count ?? 0;
  const openInvoices = bucketsQuery.data
    ? bucketsQuery.data.notDue.count + bucketsQuery.data.followingUp.count + bucketsQuery.data.notFollowedUp.count
    : null;

  return {
    greeting,
    needsYou: {
      /** A new account sees the checklist; the list too when something already needs them. */
      show: !isNewAccount || total > 0,
      rows: needsYouRows,
      count: total,
      moreCount: Math.max(0, total - needsYouRows.length),
      isCaughtUp: !needsYouLoading && !needsYouError && !isNewAccount && total === 0,
      caughtUpText:
        followingUpCount > 0
          ? `Nudge is following up on ${plural(followingUpCount, "invoice", "invoices")}. Nothing needs you right now.`
          : "Nothing needs you right now.",
      isLoading: needsYouLoading,
      isError: needsYouError,
      onRetry: () => void needsYouQuery.refetch(),
      isSaving: markHandled.isPending,
      actionError:
        rowError && (rowError.rowId === null || items.some((i) => i.id === rowError.rowId)) ? rowError.text : null,
      onOpenReply,
      onHandle: onHandleRow,
      onReconnect,
      isReconnecting: authorize.isPending,
    },
    replySheet: {
      isOpen: replySheet !== null,
      title: replySheet?.title ?? "",
      meta: replySheet?.meta ?? "",
      text: replySheet?.text ?? "",
      stoppedNote: replySheet?.stoppedNote ?? "",
      mailto: replySheet?.mailto ?? null,
      // A newer reply took the opened one's place (after a 409, or the minute's refresh): say so.
      note: replyNote ?? (replyChanged ? CHANGED_NOTE : null),
      isSaving: markHandled.isPending,
      onClose: onCloseReply,
      onMarkHandled: onMarkReplyHandled,
    },
    dayOne: {
      show: isNewAccount,
      // Step 1 is done only while the connection works (a DISCONNECTED row says otherwise).
      connected: !items.some((i) => i.type === "disconnected"),
      doneCount: items.some((i) => i.type === "disconnected") ? 0 : 1,
      connectedTitle: `Connect ${providerName(provider) || "your accounting system"}`,
      connectedDetail: openInvoices === null ? "" : `${plural(openInvoices, "open invoice", "open invoices")} imported`,
    },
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
