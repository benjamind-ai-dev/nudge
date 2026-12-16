import { Inject, Injectable } from "@nestjs/common";
import { sendableInvoiceWhere, type PrismaClient } from "@nudge/database";
import { SEQUENCE_RUN_STATUSES } from "@nudge/shared";
import { PRISMA_CLIENT } from "../../../common/database/database.module";
import type { ComingUp } from "../domain/coming-up-item.entity";
import type { ComingUpRepository } from "../domain/coming-up.repository";

const FALLBACK_TIMEZONE = "UTC";

@Injectable()
export class PrismaComingUpRepository implements ComingUpRepository {
  constructor(@Inject(PRISMA_CLIENT) private readonly prisma: PrismaClient) {}

  async list(businessId: string, until: Date, limit: number): Promise<ComingUp> {
    const [business, runs] = await Promise.all([
      this.prisma.business.findFirst({
        where: { id: businessId },
        select: { timezone: true },
      }),
      this.prisma.sequenceRun.findMany({
        where: {
          // Same selection the worker sends by (message-send findRunsReadyToSend),
          // limited to this business and the window.
          status: SEQUENCE_RUN_STATUSES.ACTIVE,
          nextSendAt: { lte: until },
          currentStepId: { not: null },
          invoice: { businessId, ...sendableInvoiceWhere() },
        },
        orderBy: { nextSendAt: "asc" },
        take: limit,
        select: {
          id: true,
          nextSendAt: true,
          invoice: {
            select: {
              id: true,
              invoiceNumber: true,
              customer: { select: { companyName: true } },
            },
          },
          currentStep: {
            select: {
              stepOrder: true,
              isOwnerAlert: true,
              template: { select: { name: true } },
            },
          },
        },
      }),
    ]);

    return {
      timezone: business?.timezone ?? FALLBACK_TIMEZONE,
      items: runs.flatMap((run) => {
        // Both are guaranteed by the where clause; skip defensively.
        if (!run.currentStep || !run.nextSendAt) return [];
        return [
          {
            runId: run.id,
            invoiceId: run.invoice.id,
            invoiceNumber: run.invoice.invoiceNumber,
            customerName: run.invoice.customer.companyName,
            emailName: run.currentStep.template?.name ?? `Step ${run.currentStep.stepOrder}`,
            isOwnerAlert: run.currentStep.isOwnerAlert,
            sendAt: run.nextSendAt.toISOString(),
          },
        ];
      }),
    };
  }
}
