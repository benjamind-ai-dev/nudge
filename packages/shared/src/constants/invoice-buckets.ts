/**
 * The invoice buckets (RD-12, redesign spec §6b): the Home breakdown and the
 * Invoices tabs. The API owns the rules (`apps/api/src/common/invoices/invoice-buckets.ts`);
 * these are the names and the `GET /v1/invoices/buckets` response, shared with the web app.
 */
export const INVOICE_BUCKETS = ["not_due", "following_up", "not_followed_up", "paid"] as const;
export type InvoiceBucket = (typeof INVOICE_BUCKETS)[number];

export interface InvoiceBucketTotal {
  totalCents: number;
  count: number;
}

/** Unpaid buckets sum the balance due; paid sums the invoice amount. */
export interface InvoiceBucketTotals {
  notDue: InvoiceBucketTotal;
  followingUp: InvoiceBucketTotal;
  notFollowedUp: InvoiceBucketTotal & {
    /** Days past due of the oldest one, or null when there are none. */
    oldestDaysOverdue: number | null;
  };
  paid: InvoiceBucketTotal;
}
