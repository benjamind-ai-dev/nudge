export interface ActiveRunForCustomer {
  runId: string;
  businessId: string;
  companyName: string;
}

export interface ResendEventsCustomerRepository {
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
