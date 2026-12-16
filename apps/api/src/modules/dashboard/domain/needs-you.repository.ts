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
   * Marks a reply or an owner-alert call handled. Returns false when the
   * business has no such message (wrong business, unknown id, or a message
   * that is neither a reply nor an owner alert). Marking twice keeps the first time.
   */
  markHandled(businessId: string, messageId: string, now: Date): Promise<boolean>;
}
