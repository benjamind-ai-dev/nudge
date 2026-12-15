import { Inject, Injectable } from "@nestjs/common";
import type { PrismaClient } from "@nudge/database";
import { PRISMA_CLIENT } from "../../../common/database/database.module";
import type {
  ActiveRunForCustomer,
  LatestSenderMessage,
  ResendEventsCustomerRepository,
} from "../domain/resend-events-customer.repository";

@Injectable()
export class PrismaResendEventsCustomerRepository
  implements ResendEventsCustomerRepository
{
  constructor(
    @Inject(PRISMA_CLIENT) private readonly prisma: PrismaClient,
  ) {}

  async findLatestSenderForRecipient(
    email: string,
    businessIds?: string[],
  ): Promise<LatestSenderMessage | null> {
    // tenant-scope: an untagged inbound reply has no businessId; this picks the one business that most recently emailed this address.
    const row = await this.prisma.message.findFirst({
      where: {
        channel: "email",
        sentAt: { not: null },
        recipientEmail: { equals: email, mode: "insensitive" },
        ...(businessIds && { businessId: { in: businessIds } }),
      },
      orderBy: { sentAt: "desc" },
      select: { id: true, businessId: true, customer: { select: { companyName: true } } },
    });
    if (!row) return null;
    return { messageId: row.id, businessId: row.businessId, companyName: row.customer.companyName };
  }

  async findActiveRunsByContactEmail(email: string): Promise<ActiveRunForCustomer[]> {
    const runs = await this.prisma.sequenceRun.findMany({
      where: {
        status: "active",
        invoice: {
          customer: { contactEmail: { equals: email, mode: "insensitive" } },
        },
      },
      select: {
        id: true,
        startedAt: true,
        invoice: {
          select: {
            businessId: true,
            customer: { select: { companyName: true } },
          },
        },
      },
    });

    return runs.map((run) => ({
      runId: run.id,
      businessId: run.invoice.businessId,
      companyName: run.invoice.customer.companyName,
      startedAt: run.startedAt,
    }));
  }

  async findActiveRunsForCustomer(
    businessId: string,
    customerId: string,
  ): Promise<ActiveRunForCustomer[]> {
    const runs = await this.prisma.sequenceRun.findMany({
      where: { status: "active", invoice: { businessId, customerId } },
      select: {
        id: true,
        startedAt: true,
        invoice: { select: { customer: { select: { companyName: true } } } },
      },
    });

    return runs.map((run) => ({
      runId: run.id,
      businessId,
      companyName: run.invoice.customer.companyName,
      startedAt: run.startedAt,
    }));
  }
}
