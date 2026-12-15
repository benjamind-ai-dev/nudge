export type DeliveryProblem = "bounced" | "complained" | "failed";

export interface RecordDeliveryProblemInput {
  messageId: string;
  businessId: string;
  problem: DeliveryProblem;
  /**
   * Stop every live run of this customer, but only while the customer's
   * current contact email still equals `contactEmail` (trimmed,
   * case-insensitive). Null for owner-alert messages and failed sends.
   */
  customer: { customerId: string; contactEmail: string } | null;
  /** The message's own run, always stopped or paused too (a no-op if already done). Null to leave runs alone. */
  runId: string | null;
  runAction: "stop" | "pause";
  reason: string;
}

export interface DeliveryProblemOutcome {
  /** False when the message was already bounced / complained / failed (a retry): nothing was changed. */
  transitioned: boolean;
  /** True when the customer-wide stop hit at least one run. */
  customerWide: boolean;
  /** How many runs actually changed (customer-wide plus the message's own run). 0 = nothing was left to stop or pause. */
  runsAffected: number;
}

export interface ResendEventsDeliveryProblemRepository {
  /**
   * Atomically moves the message to its problem status (unless it already
   * is bounced / complained / failed) and applies the run stop or pause. All
   * or nothing: a crash before commit means a retry redoes everything.
   */
  record(input: RecordDeliveryProblemInput): Promise<DeliveryProblemOutcome>;
}

export const RESEND_EVENTS_DELIVERY_PROBLEM_REPOSITORY = Symbol(
  "ResendEventsDeliveryProblemRepository",
);
