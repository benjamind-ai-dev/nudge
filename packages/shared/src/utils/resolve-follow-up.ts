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
 * An explicit customer override always wins, even when paused: a paused
 * override means "do not follow up this customer" and resolves to none (it does
 * NOT fall through to the default). Only a customer with no override at all
 * gets the business default, and a paused default means none. Relationship
 * tiers play no part in resolution.
 */
export function resolveFollowUpSequenceId(
  customerOverride: FollowUpCandidate | null,
  businessDefault: FollowUpCandidate | null,
): string | null {
  if (customerOverride) return customerOverride.isActive ? customerOverride.id : null;
  return businessDefault?.isActive ? businessDefault.id : null;
}
