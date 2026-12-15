export interface ResendEventsSequenceRunRepository {
  stopRun(runId: string, businessId: string, reason: string): Promise<void>;
  /**
   * Stops every active or paused run on any invoice of this customer, within
   * one business, but only while the customer's current contact email still
   * equals `contactEmail` (trimmed, case-insensitive) — a late webhook after the owner
   * fixed the address stops nothing. Returns how many runs were stopped.
   */
  stopActiveRunsForCustomer(
    businessId: string,
    customerId: string,
    contactEmail: string,
    reason: string,
  ): Promise<number>;
  pauseRun(runId: string, businessId: string, reason: string): Promise<void>;
}

export const RESEND_EVENTS_SEQUENCE_RUN_REPOSITORY = Symbol(
  "ResendEventsSequenceRunRepository",
);
