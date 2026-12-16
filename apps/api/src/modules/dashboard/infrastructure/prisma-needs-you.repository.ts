import { Inject, Injectable } from "@nestjs/common";
import {
  deadAddressMessageSql,
  type Prisma,
  type PrismaClient,
} from "@nudge/database";
import { PRISMA_CLIENT } from "../../../common/database/database.module";
import {
  UNPAID_STATUSES,
  daysPastDue,
  invoiceBucketWhere,
  startOfUtcDay,
} from "../../../common/invoices/invoice-buckets";
import type {
  MarkHandledResult,
  NeedsYouRepository,
} from "../domain/needs-you.repository";
import type { NeedsYou, NeedsYouItem } from "../domain/needs-you-item.entity";

interface ReplyRow {
  section_total: bigint;
  id: string;
  invoice_id: string;
  invoice_number: string | null;
  customer_name: string;
  recipient_email: string | null;
  reply_body: string | null;
  replied_at: Date;
}

interface EmailProblemRow {
  section_total: bigint;
  id: string;
  customer_id: string;
  customer_name: string;
  contact_email: string;
  status: "bounced" | "complained";
  updated_at: Date;
}

interface CallRow {
  section_total: bigint;
  id: string;
  invoice_id: string;
  invoice_number: string | null;
  customer_name: string;
  balance_due_cents: number;
  alerted_at: Date;
}

const UNPAID = [...UNPAID_STATUSES];

/** A section of the list: its first rows and how many it has in all. */
interface Section {
  items: NeedsYouItem[];
  count: number;
}

const EMPTY: Section = { items: [], count: 0 };

/** Rows from a raw query that carries `section_total` (COUNT(*) OVER (), before LIMIT). */
function section<R extends { section_total: bigint }>(
  rows: R[],
  toItem: (row: R) => NeedsYouItem,
): Section {
  return {
    items: rows.map(toItem),
    count: rows.length > 0 ? Number(rows[0].section_total) : 0,
  };
}

/**
 * Owner alerts a call row can show (same rule as `calls()`): the step fired
 * (anything but queued: a bounced or failed alert email still means "call
 * them"), on an invoice that is still unpaid.
 */
function callAlertWhere(businessId: string): Prisma.MessageWhereInput {
  return {
    isOwnerAlert: true,
    status: { not: "queued" },
    invoice: { businessId, status: { in: UNPAID }, balanceDueCents: { gt: 0 } },
  };
}

@Injectable()
export class PrismaNeedsYouRepository implements NeedsYouRepository {
  constructor(@Inject(PRISMA_CLIENT) private readonly prisma: PrismaClient) {}

  async list(businessId: string, now: Date, limit: number): Promise<NeedsYou> {
    // Each section returns at most `limit` rows plus its full count, so a
    // business with thousands of rows never loads them all.
    const [anyRun, ...sections] = await Promise.all([
      this.prisma.sequenceRun.findFirst({
        where: { invoice: { businessId } },
        select: { id: true },
      }),
      this.disconnected(businessId),
      this.replies(businessId, limit),
      this.overdue(businessId, now),
      this.emailProblems(businessId, limit),
      this.calls(businessId, limit),
      this.disputed(businessId, limit),
    ]);

    const items = sections.flatMap((section) => section.items);
    const total = sections.reduce((sum, section) => sum + section.count, 0);
    return {
      items: items.slice(0, limit),
      total,
      isNewAccount: anyRun === null,
    };
  }

  async markHandled(
    businessId: string,
    messageId: string,
    seenAt: Date,
  ): Promise<MarkHandledResult> {
    // Only what Home lists can be handled: a reply, or an alert on a call row.
    const message = await this.prisma.message.findFirst({
      where: {
        id: messageId,
        businessId,
        // An owner's reply to an alert email is not a customer reply.
        OR: [
          { repliedAt: { not: null }, isOwnerAlert: false },
          callAlertWhere(businessId),
        ],
      },
      select: {
        invoiceId: true,
        customerId: true,
        repliedAt: true,
        replyBody: true,
        isOwnerAlert: true,
      },
    });
    if (!message) return "not_found";

    // Raw SQL so messages.updated_at stays put: the bounced-address rule reads it.
    // Home shows one row per invoice (its latest reply or alert), so handling it
    // handles that invoice's other ones too. Already handled keeps its time.
    if (message.isOwnerAlert) {
      await this.prisma.$executeRaw`
        UPDATE messages m
        SET handled_at = now()
        FROM invoices i
        WHERE i.id = m.invoice_id
          AND i.business_id = m.business_id
          AND m.business_id = ${businessId}::uuid
          AND m.invoice_id = ${message.invoiceId}::uuid
          AND m.is_owner_alert = true
          AND m.status <> 'queued'
          AND m.handled_at IS NULL
          -- Only alerts the owner could have seen: up to the clicked alert and
          -- the time Home showed, so a newer one stays open.
          AND date_trunc('milliseconds', COALESCE(m.sent_at, m.created_at)) <= LEAST(
            ${seenAt}::timestamptz,
            (
              SELECT date_trunc('milliseconds', COALESCE(clicked.sent_at, clicked.created_at))
              FROM messages clicked
              WHERE clicked.id = ${messageId}::uuid AND clicked.business_id = ${businessId}::uuid
            )
          )
          AND i.status = ANY(${UNPAID}::text[])
          AND i.balance_due_cents > 0
      `;
      return this.resultFor(businessId, messageId);
    }
    if (!message.repliedAt) return "not_found";
    const repliedAt = message.repliedAt;
    // Every invoice this email was recorded on (an untagged reply lands on
    // several): clear it there, and any older reply on those invoices, so no
    // older reply pops up as a "new" row afterwards.
    // A reply's handled_at is its own replied_at: a later reply is compared on
    // the worker's clock only, so it reopens the row whatever the clocks say.
    await this.prisma.$executeRaw`
      UPDATE messages
      SET handled_at = replied_at
      WHERE business_id = ${businessId}::uuid
        AND is_owner_alert = false
        AND replied_at IS NOT NULL
        -- Up to the reply Home showed: one that came in after stays open.
        AND date_trunc('milliseconds', replied_at) <= LEAST(${repliedAt}::timestamptz, ${seenAt}::timestamptz)
        -- Not handled since its latest reply (a newer reply reopens it).
        AND (handled_at IS NULL OR handled_at < replied_at)
        AND invoice_id IN (
          SELECT same.invoice_id
          FROM messages same
          WHERE same.business_id = ${businessId}::uuid
            AND same.is_owner_alert = false
            AND (
              same.id = ${messageId}::uuid
              OR (
                same.customer_id = ${message.customerId}::uuid
                AND same.replied_at = ${repliedAt}
                AND same.reply_body IS NOT DISTINCT FROM ${message.replyBody}
              )
            )
        )
    `;
    return this.resultFor(businessId, messageId);
  }

  /**
   * "changed" when the clicked row is still open after the update: something
   * newer came in after Home showed it (or the page sent a stale time). Already
   * handled (a second click) is "handled".
   */
  private async resultFor(
    businessId: string,
    messageId: string,
  ): Promise<MarkHandledResult> {
    const after = await this.prisma.message.findFirst({
      where: { id: messageId, businessId },
      select: { handledAt: true, repliedAt: true, isOwnerAlert: true },
    });
    if (!after) return "not_found";
    const stillOpen = after.isOwnerAlert
      ? after.handledAt === null
      : after.handledAt === null ||
        (after.repliedAt !== null && after.handledAt < after.repliedAt);
    return stillOpen ? "changed" : "handled";
  }

  /** The business's current accounting provider, when its connection is not connected. */
  private async disconnected(businessId: string): Promise<Section> {
    const business = await this.prisma.business.findFirst({
      where: { id: businessId },
      select: { accountingProvider: true },
    });
    if (!business) return EMPTY;
    const connection = await this.prisma.connection.findFirst({
      where: {
        businessId,
        provider: business.accountingProvider,
        status: { not: "connected" },
      },
      select: { id: true, provider: true },
    });
    if (!connection) return EMPTY;
    return {
      items: [
        {
          type: "disconnected",
          id: `disconnected:${connection.id}`,
          provider: connection.provider,
        },
      ],
      count: 1,
    };
  }

  /** The latest reply on each invoice that the owner hasn't handled, newest first. */
  private async replies(businessId: string, limit: number): Promise<Section> {
    const rows = await this.prisma.$queryRaw<ReplyRow[]>`
      SELECT *, COUNT(*) OVER () AS section_total FROM (
        -- An untagged reply is recorded on every invoice it matched (same time,
        -- same text): show that one email once.
        SELECT DISTINCT ON (customer_id, replied_at, reply_body) * FROM (
        SELECT DISTINCT ON (m.invoice_id)
          m.id::text        AS id,
          m.invoice_id::text AS invoice_id,
          m.customer_id     AS customer_id,
          i.invoice_number  AS invoice_number,
          c.company_name    AS customer_name,
          m.recipient_email AS recipient_email,
          m.reply_body      AS reply_body,
          m.replied_at      AS replied_at
        FROM messages m
        JOIN invoices  i ON i.id = m.invoice_id AND i.business_id = m.business_id
        JOIN customers c ON c.id = m.customer_id AND c.business_id = m.business_id
        WHERE m.business_id = ${businessId}::uuid
          AND m.replied_at IS NOT NULL
          AND m.is_owner_alert = false
          -- A reply that came in after "Mark handled" needs the owner again.
          AND (m.handled_at IS NULL OR m.handled_at < m.replied_at)
        ORDER BY m.invoice_id, m.replied_at DESC
        ) per_invoice
        ORDER BY customer_id, replied_at, reply_body, id
      ) latest
      ORDER BY replied_at DESC
      LIMIT ${limit}
    `;
    return section(rows, (r) => ({
      type: "reply" as const,
      id: r.id,
      invoiceId: r.invoice_id,
      invoiceNumber: r.invoice_number,
      customerName: r.customer_name,
      customerEmail: r.recipient_email,
      replyText: r.reply_body ?? "",
      repliedAt: r.replied_at.toISOString(),
    }));
  }

  /** One row for every overdue invoice nobody follows up: the RD-12 "not followed up" bucket. */
  private async overdue(businessId: string, now: Date): Promise<Section> {
    const bucket = invoiceBucketWhere("not_followed_up", businessId, now);
    const [sum, oldest] = await Promise.all([
      this.prisma.invoice.aggregate({
        where: { ...bucket, businessId },
        _sum: { balanceDueCents: true },
        _count: { _all: true },
      }),
      this.prisma.invoice.findFirst({
        where: { ...bucket, businessId },
        orderBy: { dueDate: "asc" },
        select: { dueDate: true },
      }),
    ]);
    if (sum._count._all === 0 || !oldest) return EMPTY;
    return {
      items: [
        {
          type: "overdue",
          id: "overdue",
          count: sum._count._all,
          totalCents: sum._sum.balanceDueCents ?? 0,
          oldestDaysOverdue: daysPastDue(oldest.dueDate, startOfUtcDay(now)),
        },
      ],
      count: 1,
    };
  }

  /**
   * Customers with something unpaid whose current email address is dead
   * (bounced or marked spam; the worker's rule). Clears once the address
   * changes in QuickBooks/Xero.
   */
  private async emailProblems(
    businessId: string,
    limit: number,
  ): Promise<Section> {
    const rows = await this.prisma.$queryRaw<EmailProblemRow[]>`
      SELECT *, COUNT(*) OVER () AS section_total FROM (
        SELECT DISTINCT ON (c.id)
          m.id::text      AS id,
          c.id::text      AS customer_id,
          c.company_name  AS customer_name,
          c.contact_email AS contact_email,
          m.status        AS status,
          m.updated_at    AS updated_at
        FROM customers c
        JOIN messages m ON ${deadAddressMessageSql("m", "c")}
        WHERE c.business_id = ${businessId}::uuid
          AND EXISTS (
            SELECT 1 FROM invoices i
            WHERE i.customer_id = c.id
              AND i.business_id = c.business_id
              AND i.status = ANY(${UNPAID}::text[])
              AND i.balance_due_cents > 0
          )
        ORDER BY c.id, m.updated_at DESC
      ) latest
      ORDER BY updated_at DESC
      LIMIT ${limit}
    `;
    return section(rows, (r) => ({
      type: "email_problem" as const,
      id: `email_problem:${r.customer_id}`,
      customerId: r.customer_id,
      customerName: r.customer_name,
      email: r.contact_email,
      problem: r.status,
      at: r.updated_at.toISOString(),
    }));
  }

  /** The latest unhandled owner alert on each invoice that is still unpaid. */
  private async calls(businessId: string, limit: number): Promise<Section> {
    const rows = await this.prisma.$queryRaw<CallRow[]>`
      SELECT *, COUNT(*) OVER () AS section_total FROM (
        SELECT DISTINCT ON (m.invoice_id)
          m.id::text           AS id,
          m.invoice_id::text   AS invoice_id,
          i.invoice_number     AS invoice_number,
          c.company_name       AS customer_name,
          i.balance_due_cents  AS balance_due_cents,
          COALESCE(m.sent_at, m.created_at) AS alerted_at
        FROM messages m
        JOIN invoices  i ON i.id = m.invoice_id AND i.business_id = m.business_id
        JOIN customers c ON c.id = i.customer_id AND c.business_id = i.business_id
        WHERE m.business_id = ${businessId}::uuid
          AND m.is_owner_alert = true
          AND m.handled_at IS NULL
          AND m.status <> 'queued'
          AND i.status = ANY(${UNPAID}::text[])
          AND i.balance_due_cents > 0
        ORDER BY m.invoice_id, COALESCE(m.sent_at, m.created_at) DESC
      ) latest
      ORDER BY alerted_at DESC
      LIMIT ${limit}
    `;
    return section(rows, (r) => ({
      type: "call" as const,
      id: r.id,
      invoiceId: r.invoice_id,
      invoiceNumber: r.invoice_number,
      customerName: r.customer_name,
      balanceDueCents: Number(r.balance_due_cents),
      alertedAt: r.alerted_at.toISOString(),
    }));
  }

  private async disputed(businessId: string, limit: number): Promise<Section> {
    const [count, invoices] = await Promise.all([
      this.prisma.invoice.count({
        where: { businessId, status: "disputed", balanceDueCents: { gt: 0 } },
      }),
      this.prisma.invoice.findMany({
        where: { businessId, status: "disputed", balanceDueCents: { gt: 0 } },
        select: {
          id: true,
          invoiceNumber: true,
          balanceDueCents: true,
          customer: { select: { companyName: true } },
        },
        orderBy: { updatedAt: "desc" },
        take: limit,
      }),
    ]);
    return {
      count,
      items: invoices.map((i) => ({
        type: "disputed" as const,
        id: `disputed:${i.id}`,
        invoiceId: i.id,
        invoiceNumber: i.invoiceNumber,
        customerName: i.customer.companyName,
        balanceDueCents: i.balanceDueCents,
      })),
    };
  }
}
