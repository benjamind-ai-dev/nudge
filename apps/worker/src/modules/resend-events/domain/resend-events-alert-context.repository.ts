/**
 * What the owner alert emails need to name: the customer, the invoice and the
 * address the email went to. `recipientEmail` and `customerContactEmail` are
 * customer PII — use them only inside the alert email body, never log them.
 */
export interface MessageAlertContext {
  customerId: string;
  customerName: string;
  invoiceNumber: string | null;
  amountDueCents: number;
  /** Address the failing message was sent to. */
  recipientEmail: string | null;
  /** The customer's contact email as it is right now (after any sync). */
  customerContactEmail: string | null;
  /** True for steps that email the business owner, not the customer. */
  isOwnerAlert: boolean;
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

/**
 * What a bounce / complaint / failed send of this message means:
 * - owner_alert: it went to the business owner, so the customer's runs are untouched.
 * - stale_address: the customer's address has changed since (or is unknown), so
 *   a late event must not stop runs that now go to the new address.
 * - customer: the customer's current address is the one that failed.
 */
export type EmailProblemScope =
  | { kind: "owner_alert" }
  | { kind: "stale_address" }
  | { kind: "customer"; address: string };

const normalize = (email: string | null): string | null => {
  const trimmed = email?.trim().toLowerCase();
  return trimmed ? trimmed : null;
};

export function classifyEmailProblem(context: MessageAlertContext): EmailProblemScope {
  if (context.isOwnerAlert) return { kind: "owner_alert" };
  const recipient = normalize(context.recipientEmail);
  if (!recipient || recipient !== normalize(context.customerContactEmail)) {
    return { kind: "stale_address" };
  }
  return { kind: "customer", address: recipient };
}
