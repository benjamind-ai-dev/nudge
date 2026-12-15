/**
 * What the owner alert emails need to name: the customer, the invoice and the
 * address the email went to. `recipientEmail` is customer PII — use it only
 * inside the alert email body, never log it.
 */
export interface MessageAlertContext {
  customerId: string;
  customerName: string;
  invoiceNumber: string | null;
  amountDueCents: number;
  recipientEmail: string | null;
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
