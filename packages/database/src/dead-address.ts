import { Prisma } from "@prisma/client";

/**
 * SQL condition: message `m` shows that customer `c`'s CURRENT contact email
 * is a dead address. The email to that address bounced or drew a spam
 * complaint, and nothing newer to it was sent or delivered since the problem
 * was recorded (messages.updated_at moves when the status changes).
 *
 * The worker uses it to never (re-)enroll such invoices; the API uses it for
 * Home's "Email problem" row. One rule, so the two never disagree. The problem
 * clears once the address changes in the accounting system.
 *
 * - `failed` sends never count (Resend also fails sends for quota / rate limits).
 * - Owner-alert messages never count.
 * - Every join carries business_id, so one tenant's bounce never touches another's customer.
 *
 * `m` and `c` are the aliases the caller gives `messages` and `customers`.
 */
export function deadAddressMessageSql(m = "m", c = "c"): Prisma.Sql {
  // Aliases go into the SQL as written: allow plain identifiers only, and not
  // the inner subquery's own alias.
  for (const alias of [m, c]) {
    if (!/^[a-z_][a-z0-9_]*$/.test(alias) || alias === "dead_newer") {
      throw new Error(`deadAddressMessageSql: bad alias "${alias}"`);
    }
  }
  const M = Prisma.raw(m);
  const C = Prisma.raw(c);
  return Prisma.sql`
    ${M}.customer_id = ${C}.id
    AND ${M}.business_id = ${C}.business_id
    AND ${C}.contact_email IS NOT NULL
    AND ${M}.channel = 'email'
    AND lower(trim(${M}.recipient_email)) = lower(trim(${C}.contact_email))
    AND ${M}.status IN ('bounced', 'complained')
    AND ${M}.is_owner_alert = false
    AND NOT EXISTS (
      SELECT 1
      FROM messages dead_newer
      WHERE dead_newer.customer_id = ${M}.customer_id
        AND dead_newer.business_id = ${M}.business_id
        AND dead_newer.channel = 'email'
        AND lower(trim(dead_newer.recipient_email)) = lower(trim(${M}.recipient_email))
        AND dead_newer.created_at > ${M}.updated_at
        AND dead_newer.is_owner_alert = false
        AND dead_newer.status IN ('sent', 'delivered')
    )`;
}
