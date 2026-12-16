import { deadAddressMessageSql, type PrismaClient } from "@nudge/database";

/**
 * Of the given invoices, the ones whose customer's CURRENT contact email is a
 * dead address (see `deadAddressMessageSql` in @nudge/database: the rule is
 * shared with the API's Home "Email problem" row). These must not be
 * (re-)enrolled until the address changes in the accounting system.
 */
export async function findDeadAddressInvoiceIds(
  prisma: PrismaClient,
  invoiceIds: string[],
): Promise<Set<string>> {
  if (invoiceIds.length === 0) return new Set();

  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    SELECT i.id
    FROM invoices i
    JOIN customers c ON c.id = i.customer_id AND c.business_id = i.business_id
    WHERE i.id = ANY(${invoiceIds}::uuid[])
      AND EXISTS (
        SELECT 1
        FROM messages m
        WHERE ${deadAddressMessageSql("m", "c")}
      )
  `;
  return new Set(rows.map((r) => r.id));
}
