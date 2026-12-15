/**
 * What the owner alert emails need to name: the customer, the invoice and the
 * address the email went to. `recipientEmail` and `businessAddresses` are PII —
 * use them only inside the alert email body or for comparison, never log them.
 */
export interface MessageAlertContext {
  customerId: string;
  customerName: string;
  invoiceNumber: string | null;
  amountDueCents: number;
  /** Address the failing message was sent to. */
  recipientEmail: string | null;
  /** The business's own addresses (sender and account owner): owner alerts go there. */
  businessAddresses: string[];
}

export interface ResendEventsAlertContextRepository {
  findForMessage(
    messageId: string,
    businessId: string,
  ): Promise<MessageAlertContext | null>;
}

export const RESEND_EVENTS_ALERT_CONTEXT_REPOSITORY = Symbol(
  "ResendEventsAlertContextRepository",
);

const normalize = (email: string | null): string => email?.trim().toLowerCase() ?? "";

/**
 * True when the message went to the business itself (an owner-alert step), not
 * to the customer. Decided from what the message actually did, not from the
 * step's current configuration.
 */
export function wentToBusinessOwner(context: MessageAlertContext): boolean {
  const recipient = normalize(context.recipientEmail);
  return recipient !== "" && context.businessAddresses.some((a) => normalize(a) === recipient);
}
