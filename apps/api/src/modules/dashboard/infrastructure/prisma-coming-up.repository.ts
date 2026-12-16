import { Inject, Injectable } from "@nestjs/common";
import { sendableInvoiceWhere, type Prisma, type PrismaClient } from "@nudge/database";
import { SEQUENCE_RUN_STATUSES } from "@nudge/shared";
import { PRISMA_CLIENT } from "../../../common/database/database.module";
import type { ComingUp, ComingUpItem } from "../domain/coming-up-item.entity";
import type { ComingUpRepository } from "../domain/coming-up.repository";

const FALLBACK_TIMEZONE = "UTC";

const RUN_SELECT = {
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
} satisfies Prisma.SequenceRunSelect;

type RunRow = Prisma.SequenceRunGetPayload<{ select: typeof RUN_SELECT }>;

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
          // The worker skips the first email of a run started with "Send by
          // email" unchecked (firstStepSkip, no message sent yet): not coming up.
          // Spelled out because firstStepSkip is usually NULL, and SQL's
          // NOT (NULL AND ...) would drop those runs too.
          OR: [
            { firstStepSkip: null },
            { firstStepSkip: false },
            { messages: { some: {} } },
          ],
        },
        // id breaks ties so the same rows come back on every load.
        orderBy: [{ nextSendAt: "asc" }, { id: "asc" }],
        take: limit,
        select: RUN_SELECT,
      }),
    ]);

    const now = new Date();
    return {
      timezone: business?.timezone ?? FALLBACK_TIMEZONE,
      items: runs.flatMap((run) => toDomain(run, now) ?? []),
    };
  }
}

function toDomain(run: RunRow, now: Date): ComingUpItem | null {
  // Both are guaranteed by the where clause; skip defensively.
  if (!run.currentStep || !run.nextSendAt) return null;
  // A held run that just became sendable still carries its old time; the
  // worker sends it on its next tick, so it is due now, not in the past.
  const sendAt = run.nextSendAt < now ? now : run.nextSendAt;
  return {
    runId: run.id,
    invoiceId: run.invoice.id,
    invoiceNumber: run.invoice.invoiceNumber,
    customerName: run.invoice.customer.companyName,
    emailName: run.currentStep.template?.name ?? `Step ${run.currentStep.stepOrder}`,
    isOwnerAlert: run.currentStep.isOwnerAlert,
    sendAt: sendAt.toISOString(),
  };
}
