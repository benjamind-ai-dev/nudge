export interface ActiveRunForCustomer {
  runId: string;
  businessId: string;
  companyName: string;
}

export interface ResendEventsCustomerRepository {
  /**
   * The business that most recently sent an email to this address, or null.
   * Cross-tenant by design: decides which single business an untagged reply
   * belongs to.
   */
  findLatestSenderBusinessForRecipient(email: string): Promise<string | null>;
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
