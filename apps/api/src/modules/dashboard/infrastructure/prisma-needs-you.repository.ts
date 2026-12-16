import { Inject, Injectable } from "@nestjs/common";
import { deadAddressMessageSql, type PrismaClient } from "@nudge/database";
import { PRISMA_CLIENT } from "../../../common/database/database.module";
import {
  UNPAID_STATUSES,
  daysPastDue,
  invoiceBucketWhere,
  startOfUtcDay,
} from "../../../common/invoices/invoice-buckets";
import type { NeedsYouRepository } from "../domain/needs-you.repository";
import type { NeedsYou, NeedsYouItem } from "../domain/needs-you-item.entity";

interface ReplyRow {
  id: string;
  invoice_id: string;
  invoice_number: string | null;
  customer_name: string;
  recipient_email: string | null;
  reply_body: string | null;
  replied_at: Date;
}

interface EmailProblemRow {
  id: string;
  customer_id: string;
  customer_name: string;
  contact_email: string;
  status: "bounced" | "complained";
  updated_at: Date;
}

interface CallRow {
  id: string;
  invoice_id: string;
  invoice_number: string | null;
  customer_name: string;
  balance_due_cents: number;
  alerted_at: Date;
}

const UNPAID = [...UNPAID_STATUSES];

@Injectable()
export class PrismaNeedsYouRepository implements NeedsYouRepository {
  constructor(@Inject(PRISMA_CLIENT) private readonly prisma: PrismaClient) {}

  async list(businessId: string, now: Date, limit: number): Promise<NeedsYou> {
    const [disconnected, replies, overdue, emailProblems, calls, disputed, anyRun] = await Promise.all([
      this.disconnected(businessId),
      this.replies(businessId),
      this.overdue(businessId, now),
      this.emailProblems(businessId),
      this.calls(businessId),
      this.disputed(businessId),
      this.prisma.sequenceRun.findFirst({
        where: { invoice: { businessId } },
        select: { id: true },
      }),
    ]);

    const items: NeedsYouItem[] = [
      ...disconnected,
      ...replies,
      ...overdue,
      ...emailProblems,
      ...calls,
      ...disputed,
    ];
    return { items: items.slice(0, limit), total: items.length, isNewAccount: anyRun === null };
  }

  async markHandled(businessId: string, messageId: string, now: Date): Promise<boolean> {
    const message = await this.prisma.message.findFirst({
      where: {
        id: messageId,
        businessId,
        OR: [{ repliedAt: { not: null } }, { isOwnerAlert: true }],
      },
      select: { invoiceId: true, repliedAt: true, isOwnerAlert: true, sentAt: true, createdAt: true },
    });
    if (!message) return false;

    // Home shows one row per invoice (its latest reply or alert), so handling
    // it handles that invoice's earlier ones too. Already handled keeps its time.
    await this.prisma.message.updateMany({
      where: message.isOwnerAlert
        ? {
            businessId,
            invoiceId: message.invoiceId,
            isOwnerAlert: true,
            handledAt: null,
            createdAt: { lte: message.createdAt },
          }
        : {
            businessId,
            invoiceId: message.invoiceId,
            handledAt: null,
            repliedAt: { not: null, lte: message.repliedAt ?? now },
          },
      data: { handledAt: now },
    });
    return true;
  }

  private async disconnected(businessId: string): Promise<NeedsYouItem[]> {
    const connections = await this.prisma.connection.findMany({
      where: { businessId, status: { not: "connected" } },
      select: { id: true, provider: true, updatedAt: true },
      orderBy: { updatedAt: "desc" },
    });
    return connections.map((c) => ({
      type: "disconnected" as const,
      id: `disconnected:${c.id}`,
      provider: c.provider,
      since: c.updatedAt.toISOString(),
    }));
  }

  /** The latest reply on each invoice that the owner hasn't handled, newest first. */
  private async replies(businessId: string): Promise<NeedsYouItem[]> {
    const rows = await this.prisma.$queryRaw<ReplyRow[]>`
      SELECT * FROM (
        SELECT DISTINCT ON (m.invoice_id)
          m.id::text        AS id,
          m.invoice_id::text AS invoice_id,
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
          AND m.handled_at IS NULL
        ORDER BY m.invoice_id, m.replied_at DESC
      ) latest
      ORDER BY replied_at DESC
    `;
    return rows.map((r) => ({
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
  private async overdue(businessId: string, now: Date): Promise<NeedsYouItem[]> {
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
    if (sum._count._all === 0 || !oldest) return [];
    return [
      {
        type: "overdue",
        id: "overdue",
        count: sum._count._all,
        totalCents: sum._sum.balanceDueCents ?? 0,
        oldestDaysOverdue: daysPastDue(oldest.dueDate, startOfUtcDay(now)),
      },
    ];
  }

  /**
   * Customers with something unpaid whose current email address is dead
   * (bounced or marked spam; the worker's rule). Clears once the address
   * changes in QuickBooks/Xero.
   */
  private async emailProblems(businessId: string): Promise<NeedsYouItem[]> {
    const rows = await this.prisma.$queryRaw<EmailProblemRow[]>`
      SELECT * FROM (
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
    `;
    return rows.map((r) => ({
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
  private async calls(businessId: string): Promise<NeedsYouItem[]> {
    const rows = await this.prisma.$queryRaw<CallRow[]>`
      SELECT * FROM (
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
          AND m.status IN ('sent', 'delivered')
          AND i.status = ANY(${UNPAID}::text[])
          AND i.balance_due_cents > 0
        ORDER BY m.invoice_id, COALESCE(m.sent_at, m.created_at) DESC
      ) latest
      ORDER BY alerted_at DESC
    `;
    return rows.map((r) => ({
      type: "call" as const,
      id: r.id,
      invoiceId: r.invoice_id,
      invoiceNumber: r.invoice_number,
      customerName: r.customer_name,
      balanceDueCents: Number(r.balance_due_cents),
      alertedAt: r.alerted_at.toISOString(),
    }));
  }

  private async disputed(businessId: string): Promise<NeedsYouItem[]> {
    const invoices = await this.prisma.invoice.findMany({
      where: { businessId, status: "disputed" },
      select: {
        id: true,
        invoiceNumber: true,
        balanceDueCents: true,
        updatedAt: true,
        customer: { select: { companyName: true } },
      },
      orderBy: { updatedAt: "desc" },
    });
    return invoices.map((i) => ({
      type: "disputed" as const,
      id: `disputed:${i.id}`,
      invoiceId: i.id,
      invoiceNumber: i.invoiceNumber,
      customerName: i.customer.companyName,
      balanceDueCents: i.balanceDueCents,
      since: i.updatedAt.toISOString(),
    }));
  }
}
