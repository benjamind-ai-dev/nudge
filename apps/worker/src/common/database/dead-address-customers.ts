import type { PrismaClient } from "@nudge/database";

/**
 * Of the given invoices, the ones whose customer's CURRENT contact email is a
 * dead address: a hard-stop email to that address bounced, or drew a spam
 * complaint, and nothing newer to it was sent or delivered since. These must
 * not be (re-)enrolled until the address changes in the accounting system.
 *
 * - `failed` sends never count (Resend also fails sends for quota / rate limits).
 * - Complaints are stored as message status `failed`; they are found through
 *   the run that was stopped with reason `spam_complaint`.
 * - Every join carries business_id, so one tenant's bounce never touches another's customer.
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
      AND c.contact_email IS NOT NULL
      AND EXISTS (
        SELECT 1
        FROM messages m
        LEFT JOIN sequence_runs r ON r.id = m.sequence_run_id
        WHERE m.customer_id = c.id
          AND m.business_id = c.business_id
          AND m.channel = 'email'
          AND lower(trim(m.recipient_email)) = lower(trim(c.contact_email))
          AND (m.status = 'bounced' OR r.stopped_reason = 'spam_complaint')
          AND NOT EXISTS (
            SELECT 1
            FROM messages n
            WHERE n.customer_id = m.customer_id
              AND n.business_id = m.business_id
              AND n.channel = 'email'
              AND lower(trim(n.recipient_email)) = lower(trim(m.recipient_email))
              AND n.created_at > m.created_at
              AND n.status IN ('sent', 'delivered')
          )
      )
  `;
  return new Set(rows.map((r) => r.id));
}
