/** One follow-up email Nudge will send soon (Home "Coming up this week"). */
export interface ComingUpItem {
  runId: string;
  invoiceId: string;
  invoiceNumber: string | null;
  customerName: string;
  /** The email's name from the library, or "Reminder N" ("Alert to you" for an owner alert) when the step has none. */
  emailName: string;
  /** True when this step alerts the business owner instead of emailing the customer. */
  isOwnerAlert: boolean;
  sendAt: string; // ISO 8601 UTC
}

export interface ComingUp {
  /** The business's IANA time zone, so the page shows send times in it. */
  timezone: string;
  items: ComingUpItem[];
}
