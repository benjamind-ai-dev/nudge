export interface ResendEventsSequenceRunRepository {
  stopRun(runId: string, businessId: string, reason: string): Promise<void>;
  /**
   * Stops every active or paused run on any invoice of this customer, within
   * one business. Returns how many runs were stopped.
   */
  stopActiveRunsForCustomer(
    businessId: string,
    customerId: string,
    reason: string,
  ): Promise<number>;
  pauseRun(runId: string, businessId: string, reason: string): Promise<void>;
}

export const RESEND_EVENTS_SEQUENCE_RUN_REPOSITORY = Symbol(
  "ResendEventsSequenceRunRepository",
);
