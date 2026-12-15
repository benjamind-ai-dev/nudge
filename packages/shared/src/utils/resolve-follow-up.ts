export interface FollowUpCandidate {
  id: string;
  isActive: boolean;
}

/**
 * Which follow-up (Sequence) an invoice's customer gets. The one rule used by
 * both the worker's sequence-trigger and the API's manual "start follow-up".
 * It is the old chain with only the last step swapped (default tier -> business
 * default follow-up):
 *
 *   1. active customer override           -> use it
 *   2. paused or missing override         -> fall through
 *   3. the customer's tier has a sequence -> active: use it; paused: NONE
 *                                            (a deliberately paused tier follow-up
 *                                            does not demote the customer to the default)
 *   4. otherwise the business default     -> active: use it; paused or missing: NONE
 *
 * Pausing the default (or emptying it) is allowed: a paused default means "don't auto-send",
 * exactly like any other paused follow-up.
 *
 * "None" means the invoice is not enrolled. Callers pass `tierSequence` only
 * when the tier's sequence belongs to the same business.
 */
export function resolveFollowUpSequenceId(
  customerOverride: FollowUpCandidate | null,
  tierSequence: FollowUpCandidate | null,
  businessDefault: FollowUpCandidate | null,
): string | null {
  if (customerOverride?.isActive) return customerOverride.id;
  if (tierSequence) return tierSequence.isActive ? tierSequence.id : null;
  return businessDefault?.isActive ? businessDefault.id : null;
}
