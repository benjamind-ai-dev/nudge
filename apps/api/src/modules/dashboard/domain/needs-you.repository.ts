import type { NeedsYou } from "./needs-you-item.entity";

/**
 * handled: the row is cleared (or already was).
 * not_found: the business has no such row (wrong business, unknown id, neither
 *   a reply nor a listed alert).
 * changed: something newer came in after Home showed the row; it stays open.
 */
export type MarkHandledResult = "handled" | "not_found" | "changed";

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
   * nothing newer is handled, so the owner never clears what they didn't see.
   * Marking twice keeps the first time.
   */
  markHandled(
    businessId: string,
    messageId: string,
    seenAt: Date,
  ): Promise<MarkHandledResult>;
}
