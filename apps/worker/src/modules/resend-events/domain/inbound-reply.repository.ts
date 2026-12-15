/** What a reply does inside one business. */
export interface InboundReplyEntry {
  businessId: string;
  companyName: string;
  /** Messages (ours, outbound) to attach the reply to. */
  messageIds: string[];
  /** Active runs to stop. May be empty: the owner is still alerted. */
  runIds: string[];
}

export interface InboundReplyRecord {
  businessId: string;
  companyName: string;
  sequenceStopped: boolean;
  alertSentAt: Date | null;
}

export interface CommitInboundReplyInput {
  /** Resend's id for the inbound email: the identity of "this reply". */
  emailId: string;
  replyBody: string;
  repliedAt: Date;
  stoppedReason: string;
  entries: InboundReplyEntry[];
}

export interface InboundReplyRepository {
  /** Rows for this inbound email. Non-empty means it was fully recorded. */
  findByEmailId(emailId: string): Promise<InboundReplyRecord[]>;
  /**
   * Atomically claims the inbound email, records the reply body on the
   * messages and stops the runs. Each row keeps this reply's own text and
   * whether a run was actually stopped (read back with findByEmailId). Returns "duplicate" (and changes nothing)
   * when another delivery already claimed it. Because claim, record and stop
   * share one transaction, a claim only exists once all of it happened.
   */
  commit(input: CommitInboundReplyInput): Promise<"committed" | "duplicate">;
  /**
   * Takes the right to send this alert. Only one caller wins; a claim older
   * than 10 minutes (a crashed sender) can be taken again. False when the
   * alert is already sent or someone else holds a fresh claim.
   */
  claimAlert(emailId: string, businessId: string): Promise<boolean>;
  /** Gives the claim back after a failed send so the next retry can try again. */
  releaseAlert(emailId: string, businessId: string): Promise<void>;
  markAlertSent(emailId: string, businessId: string): Promise<void>;
}

export const INBOUND_REPLY_REPOSITORY = Symbol("InboundReplyRepository");
