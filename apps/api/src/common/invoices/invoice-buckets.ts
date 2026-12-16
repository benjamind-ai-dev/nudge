import type { Prisma } from "@nudge/database";
import { SEQUENCE_RUN_STATUSES } from "@nudge/shared";

/**
 * The one definition of the invoice buckets (RD-12, redesign spec §6b), used by
 * the dashboard's Outstanding, the Home breakdown and the Invoices tabs, so the
 * numbers always agree.
 *
 * Unpaid = open/overdue/partial with a balance left. Every unpaid invoice is in
 * exactly one of the first three buckets, by **due date** (not status: a partly
 * paid invoice stays `partial` after its due date):
 * - `not_due`: due today or later, whether or not a follow-up exists.
 * - `following_up`: past due, with an active or paused follow-up.
 * - `not_followed_up`: past due, with no active or paused follow-up (none,
 *   finished, or stopped for any reason).
 * - `paid`: paid in the last 90 days.
 *
 * "Today" is the UTC calendar day, the same day boundary the worker uses
 * (`CURRENT_DATE`) when it marks invoices overdue.
 */
export const INVOICE_BUCKETS = ["not_due", "following_up", "not_followed_up", "paid"] as const;
export type InvoiceBucket = (typeof INVOICE_BUCKETS)[number];

export const UNPAID_STATUSES = ["open", "overdue", "partial"] as const;
export const PAID_WINDOW_DAYS = 90;

const DAY_MS = 24 * 60 * 60 * 1000;
const FOLLOWING_UP_RUN_STATUSES = [SEQUENCE_RUN_STATUSES.ACTIVE, SEQUENCE_RUN_STATUSES.PAUSED];

/** Midnight UTC of `now`'s UTC calendar day: what a `@db.Date` due date compares against. */
export function startOfUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/** Whole days a due date is past `today` (both midnight UTC). */
export function daysPastDue(dueDate: Date, today: Date): number {
  return Math.round((today.getTime() - dueDate.getTime()) / DAY_MS);
}

/** Every invoice that counts toward Outstanding. */
export function unpaidInvoiceWhere(businessId: string): Prisma.InvoiceWhereInput {
  return {
    businessId,
    status: { in: [...UNPAID_STATUSES] },
    balanceDueCents: { gt: 0 },
  };
}

export function invoiceBucketWhere(
  bucket: InvoiceBucket,
  businessId: string,
  now: Date,
): Prisma.InvoiceWhereInput {
  const today = startOfUtcDay(now);
  const activeRun = { status: { in: FOLLOWING_UP_RUN_STATUSES } };

  switch (bucket) {
    case "not_due":
      return { ...unpaidInvoiceWhere(businessId), dueDate: { gte: today } };
    case "following_up":
      return {
        ...unpaidInvoiceWhere(businessId),
        dueDate: { lt: today },
        sequenceRuns: { some: activeRun },
      };
    case "not_followed_up":
      return {
        ...unpaidInvoiceWhere(businessId),
        dueDate: { lt: today },
        sequenceRuns: { none: activeRun },
      };
    case "paid":
      return {
        businessId,
        status: "paid",
        paidAt: { gte: new Date(now.getTime() - PAID_WINDOW_DAYS * DAY_MS) },
      };
  }
}
