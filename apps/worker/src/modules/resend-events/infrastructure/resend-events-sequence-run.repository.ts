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
    // Tenant-scoped through the invoice, and live runs only: a run that
    // already completed or stopped keeps its outcome.
    await this.prisma.sequenceRun.updateMany({
      where: {
        id: runId,
        status: { in: [SEQUENCE_RUN_STATUSES.ACTIVE, SEQUENCE_RUN_STATUSES.PAUSED] },
        invoice: { businessId },
      },
      data: { status: "stopped", stoppedReason: reason, completedAt: new Date() },
    });
  }

  async pauseRun(runId: string, _businessId: string, reason: string): Promise<void> {
    await this.prisma.sequenceRun.update({
      where: { id: runId },
      data: { status: "paused", pausedReason: reason },
    });
  }
}
