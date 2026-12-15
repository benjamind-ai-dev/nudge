export interface ActiveRunForCustomer {
  runId: string;
  businessId: string;
  companyName: string;
  startedAt: Date;
}

export interface LatestSenderMessage {
  messageId: string;
  businessId: string;
  companyName: string;
}

export interface ResendEventsCustomerRepository {
  /**
   * The most recent email we sent to this address (optionally only from the
   * given businesses), or null. Cross-tenant by design: decides which single
   * business an untagged reply belongs to.
   */
  findLatestSenderForRecipient(
    email: string,
    businessIds?: string[],
  ): Promise<LatestSenderMessage | null>;
  findActiveRunsByContactEmail(email: string): Promise<ActiveRunForCustomer[]>;
  /** Active runs on any of this customer's invoices, within one business. */
  findActiveRunsForCustomer(
    businessId: string,
    customerId: string,
  ): Promise<ActiveRunForCustomer[]>;
}

export const RESEND_EVENTS_CUSTOMER_REPOSITORY = Symbol(
  "ResendEventsCustomerRepository",
);
