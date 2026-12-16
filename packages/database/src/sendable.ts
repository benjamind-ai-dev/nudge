import type { Prisma } from "@prisma/client";
import { entitledBusinessWhere } from "./entitlement";

/** Invoice providers Nudge sends follow-ups for. */
export const SENDABLE_INVOICE_PROVIDERS = ["quickbooks", "xero"] as const;

/** The connection status a send needs. */
export const SENDABLE_CONNECTION_STATUS = "connected";

/**
 * Invoice filter for "we may email about this invoice right now". The worker
 * sends by it, and the API's "Coming up" lists by it, so they never disagree:
 * - the business is not deleted and its account is paid, and
 * - the connection for the invoice's own provider is `connected`, and
 * - that connection has finished a sync since it was (re)connected.
 *
 * When tokens expire or access is revoked, sync stops, so the invoice may
 * already be paid without us knowing. Runs are held (left active, not sent)
 * until the business reconnects and a sync has caught up. An invoice from any
 * other provider is held.
 */
export function sendableInvoiceWhere(): Prisma.InvoiceWhereInput {
  return {
    business: entitledBusinessWhere(),
    OR: SENDABLE_INVOICE_PROVIDERS.map((provider) => ({
      provider,
      business: {
        connections: {
          some: {
            provider,
            status: SENDABLE_CONNECTION_STATUS,
            lastSyncedAt: { not: null },
          },
        },
      },
    })),
  };
}
