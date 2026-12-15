export const STOPPED_REASONS = {
  PAYMENT_RECEIVED: "payment_received",
  INVOICE_VOIDED: "invoice_voided",
  CLIENT_REPLIED: "client_replied",
  MANUALLY_STOPPED: "manual_stop",
  SUBSCRIPTION_CANCELLED: "subscription_cancelled",
  EMAIL_BOUNCED: "email_bounced",
  SPAM_COMPLAINT: "spam_complaint",
  REASSIGNED: "reassigned",
} as const;

export type StoppedReason =
  (typeof STOPPED_REASONS)[keyof typeof STOPPED_REASONS];

/**
 * Stop reasons that mean "a human has to act before follow-ups resume".
 * Neither the sequence trigger nor the days-recalc check may auto-enroll an
 * invoice that has ANY previous run stopped for one of these (not only the
 * latest one).
 */
export const NO_AUTO_RESTART_STOPPED_REASONS: readonly StoppedReason[] = [
  STOPPED_REASONS.CLIENT_REPLIED,
  STOPPED_REASONS.MANUALLY_STOPPED,
  STOPPED_REASONS.EMAIL_BOUNCED,
  STOPPED_REASONS.SPAM_COMPLAINT,
];

export const PAUSED_REASONS = {
  SPAM_COMPLAINT: "spam_complaint",
  MANUAL_PAUSE: "manual_pause",
  SEQUENCE_PAUSED: "sequence_paused",
  /** A send failed; the owner restarts the run from Nudge. Paused runs already block re-enrollment. */
  EMAIL_FAILED: "email_failed",
} as const;

export type PausedReason =
  (typeof PAUSED_REASONS)[keyof typeof PAUSED_REASONS];

export const SEQUENCE_RUN_STATUSES = {
  ACTIVE: "active",
  PAUSED: "paused",
  STOPPED: "stopped",
  COMPLETED: "completed",
} as const;

export type SequenceRunStatus =
  (typeof SEQUENCE_RUN_STATUSES)[keyof typeof SEQUENCE_RUN_STATUSES];
