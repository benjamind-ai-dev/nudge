/**
 * One row of Home's "Needs you" list (RD-03, decision D7: 6 kinds).
 * Each kind carries what its row shows and what its one action needs.
 */
export type NeedsYouItem =
  | {
      /** QuickBooks/Xero is not connected: sending and syncing are held. → Reconnect */
      type: "disconnected";
      id: string;
      provider: string;
      since: string; // ISO 8601 UTC
    }
  | {
      /** A customer replied to a follow-up email. → Read (reply sheet: reply by email, mark handled) */
      type: "reply";
      id: string; // the message id: "Mark handled" takes it
      invoiceId: string;
      invoiceNumber: string | null;
      customerName: string;
      customerEmail: string | null;
      replyText: string;
      repliedAt: string;
    }
  | {
      /** Overdue invoices nobody is following up, as one row. → Start follow-ups (RD-04) */
      type: "overdue";
      id: string;
      count: number;
      totalCents: number;
      oldestDaysOverdue: number;
    }
  | {
      /** The customer's current email bounced or was marked spam. → Fix in QuickBooks/Xero (RD-10) */
      type: "email_problem";
      id: string;
      customerId: string;
      customerName: string;
      email: string;
      problem: "bounced" | "complained";
      at: string;
    }
  | {
      /** An owner-alert step fired and the invoice is still unpaid. → View invoice / mark handled */
      type: "call";
      id: string; // the alert message id: "Mark handled" takes it
      invoiceId: string;
      invoiceNumber: string | null;
      customerName: string;
      balanceDueCents: number;
      alertedAt: string;
    }
  | {
      /** The invoice is disputed; its follow-up is paused. → View invoice */
      type: "disputed";
      id: string;
      invoiceId: string;
      invoiceNumber: string | null;
      customerName: string;
      balanceDueCents: number;
      since: string;
    };

export type NeedsYouType = NeedsYouItem["type"];

export interface NeedsYou {
  items: NeedsYouItem[];
  /** All rows, not just the ones returned (the sidebar's Home count). */
  total: number;
  /** No follow-up was ever started: Home shows the day-one checklist. */
  isNewAccount: boolean;
}
