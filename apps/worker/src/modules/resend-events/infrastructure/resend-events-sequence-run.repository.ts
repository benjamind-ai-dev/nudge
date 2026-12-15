import { Inject, Injectable } from "@nestjs/common";
import type { PrismaClient } from "@nudge/database";
import { SEQUENCE_RUN_STATUSES } from "@nudge/shared";
import { PRISMA_CLIENT } from "../../../common/database/database.module";
import type { ResendEventsSequenceRunRepository } from "../domain/resend-events-sequence-run.repository";

@Injectable()
export class PrismaResendEventsSequenceRunRepository
  implements ResendEventsSequenceRunRepository
{
  constructor(
    @Inject(PRISMA_CLIENT) private readonly prisma: PrismaClient,
  ) {}

  async stopRun(runId: string, businessId: string, reason: string): Promise<void> {
    // Only live runs: a run that already completed or stopped keeps its outcome.
    await this.prisma.sequenceRun.updateMany({
      where: {
        id: runId,
        status: { in: [SEQUENCE_RUN_STATUSES.ACTIVE, SEQUENCE_RUN_STATUSES.PAUSED] },
        invoice: { businessId },
      },
      data: { status: "stopped", stoppedReason: reason, completedAt: new Date() },
    });
  }

  async stopActiveRunsForCustomer(
    businessId: string,
    customerId: string,
    contactEmail: string,
    reason: string,
  ): Promise<number> {
    // Raw SQL so the address compare can trim and lower-case both sides.
    return this.prisma.$executeRaw`
      UPDATE sequence_runs r
      SET status = 'stopped', stopped_reason = ${reason}, completed_at = NOW(), updated_at = NOW()
      FROM invoices i
      JOIN customers c ON c.id = i.customer_id AND c.business_id = i.business_id
      WHERE r.invoice_id = i.id
        AND i.business_id = ${businessId}::uuid
        AND i.customer_id = ${customerId}::uuid
        AND r.status IN ('active', 'paused')
        AND lower(trim(c.contact_email)) = lower(trim(${contactEmail}))
    `;
  }

  async pauseRun(runId: string, _businessId: string, reason: string): Promise<void> {
    await this.prisma.sequenceRun.update({
      where: { id: runId },
      data: { status: "paused", pausedReason: reason },
    });
  }
}
