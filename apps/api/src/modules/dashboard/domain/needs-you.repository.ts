import type { NeedsYou } from "./needs-you-item.entity";

export const NEEDS_YOU_REPOSITORY = Symbol("NEEDS_YOU_REPOSITORY");

export interface NeedsYouRepository {
  /**
   * Every row that needs the owner, in display order: disconnected, replies
   * (newest first), overdue, email problems, calls, disputed. Returns the first
   * `limit` rows and the total.
   */
  list(businessId: string, now: Date, limit: number): Promise<NeedsYou>;

  /**
   * Marks a reply or an owner-alert call handled. A reply is stamped with its
   * own reply time, so a later reply (same worker clock) always reopens it.
   * `seenAt` is the row's time as Home showed it (repliedAt / alertedAt):
   * nothing newer is handled, so the owner never clears what they didn't see. Returns false when the business has no
   * such row on Home (wrong business, unknown id, or neither a reply nor a
   * listed alert). Marking twice keeps the first time.
   */
  markHandled(
    businessId: string,
    messageId: string,
    seenAt: Date,
  ): Promise<boolean>;
}
