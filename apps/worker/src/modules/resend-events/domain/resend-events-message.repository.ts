export type MessageStatus =
  | "sent"
  | "delivered"
  | "opened"
  | "clicked"
  | "bounced"
  | "complained"
  | "failed";

export interface MessageRecord {
  id: string;
  businessId: string;
  sequenceRunId: string | null;
  status: MessageStatus;
  /** Recorded at send time: the message went to the business owner, not the customer. */
  isOwnerAlert: boolean;
  openedAt: Date | null;
  clickedAt: Date | null;
}

export interface SentEmailMessage {
  id: string;
  businessId: string;
}

/** The outbound email a tagged reply points at, with its run's state. */
export interface ReplyTarget {
  messageId: string;
  businessId: string;
  customerId: string;
  companyName: string;
  recipientEmail: string | null;
}

export interface ResendEventsMessageRepository {
  /**
   * Looks up the email a reply's Reply-To tag names. Cross-tenant by design:
   * the inbound webhook carries no businessId; the returned businessId scopes
   * every write that follows. Null when the id is unknown or not an email.
   */
  findReplyTarget(messageId: string): Promise<ReplyTarget | null>;
  findByExternalId(externalMessageId: string): Promise<MessageRecord | null>;
  /**
   * Sets the status. A message never leaves bounced / complained / failed, so a
   * late "delivered" cannot overwrite them. Resolves true when the status
   * actually changed, false when it was already set or terminal. Throws when
   * the message does not exist for this business.
   */
  updateStatus(id: string, businessId: string, status: MessageStatus): Promise<boolean>;
  /**
   * Sets openedAt only if not already set (first-write-wins).
   * A zero-update result is not an error — it means the field was already set.
   */
  updateOpenedAt(id: string, businessId: string, openedAt: Date): Promise<void>;
  /**
   * Sets clickedAt only if not already set (first-write-wins).
   * A zero-update result is not an error — it means the field was already set.
   */
  updateClickedAt(id: string, businessId: string, clickedAt: Date): Promise<void>;
  /**
   * Returns the most recently sent email message on the given run, or null
   * if the run has no sent email messages. Used to identify which outbound
   * follow-up a client reply pertains to.
   */
  findLatestSentEmailForRun(runId: string): Promise<SentEmailMessage | null>;
  /**
   * Records the client's reply body and replied-at timestamp on the given
   * message. Tenant-scoped via businessId.
   */
  markReplied(
    id: string,
    businessId: string,
    replyBody: string,
    repliedAt: Date,
  ): Promise<void>;
}

export const RESEND_EVENTS_MESSAGE_REPOSITORY = Symbol(
  "ResendEventsMessageRepository",
);
