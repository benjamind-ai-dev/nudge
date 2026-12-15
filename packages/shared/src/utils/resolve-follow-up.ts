export interface FollowUpCandidate {
  id: string;
  isActive: boolean;
}

/**
 * Which follow-up (Sequence) an invoice's customer gets. The one rule used by
 * both the worker's sequence-trigger and the API's manual "start follow-up":
 *
 *   customer override -> business default follow-up -> none
 *
 * A paused (inactive) override falls through to the default rather than
 * blocking the customer. A paused default means none: the invoice is not
 * enrolled and stays "Overdue, not followed up". Relationship tiers play no
 * part in resolution.
 */
export function resolveFollowUpSequenceId(
  customerOverride: FollowUpCandidate | null,
  businessDefault: FollowUpCandidate | null,
): string | null {
  if (customerOverride?.isActive) return customerOverride.id;
  if (businessDefault?.isActive) return businessDefault.id;
  return null;
}
