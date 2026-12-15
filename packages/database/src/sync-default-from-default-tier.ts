import type { Prisma } from "@prisma/client";

/**
 * Relationship tiers stay editable until RD-06, so keep `sequences.is_default` in step with
 * them: the default follow-up is the sequence of the business's default tier (same business
 * only), preferring an active one. If the default tier has no usable sequence the default is
 * cleared. Call inside the same transaction as any write that changes a tier's `isDefault`
 * or `sequenceId`. Unsets before setting because the partial unique index allows one default.
 */
export async function syncDefaultFromDefaultTier(
  tx: Prisma.TransactionClient,
  businessId: string,
): Promise<void> {
  const tiers = await tx.relationshipTier.findMany({
    where: { businessId, isDefault: true, sequenceId: { not: null } },
    orderBy: { sortOrder: "asc" },
    select: { sequence: { select: { id: true, isActive: true, businessId: true } } },
  });
  const candidates = tiers
    .map((t) => t.sequence)
    .filter((s): s is NonNullable<typeof s> => s !== null && s.businessId === businessId);
  const target = candidates.find((s) => s.isActive) ?? candidates[0] ?? null;

  await tx.sequence.updateMany({
    where: { businessId, isDefault: true, ...(target && { id: { not: target.id } }) },
    data: { isDefault: false },
  });
  if (target) {
    await tx.sequence.updateMany({ where: { id: target.id, businessId }, data: { isDefault: true } });
  }
}
