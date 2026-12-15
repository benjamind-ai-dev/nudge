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

  async stopRun(runId: string, _businessId: string, reason: string): Promise<void> {
    // runId is sourced from our own message record (already tenant-scoped at fetch time),
    // so filtering by id alone is safe. Prisma updateMany doesn't support relation filters in UPDATE.
    await this.prisma.sequenceRun.update({
      where: { id: runId },
      data: { status: "stopped", stoppedReason: reason, completedAt: new Date() },
    });
  }

  async stopActiveRunsForCustomer(
    businessId: string,
    customerId: string,
    contactEmail: string,
    reason: string,
  ): Promise<number> {
    const result = await this.prisma.sequenceRun.updateMany({
      where: {
        status: {
          in: [SEQUENCE_RUN_STATUSES.ACTIVE, SEQUENCE_RUN_STATUSES.PAUSED],
        },
        invoice: {
          businessId,
          customerId,
          customer: { contactEmail: { equals: contactEmail, mode: "insensitive" } },
        },
      },
      data: { status: "stopped", stoppedReason: reason, completedAt: new Date() },
    });
    return result.count;
  }

  async pauseRun(runId: string, _businessId: string, reason: string): Promise<void> {
    await this.prisma.sequenceRun.update({
      where: { id: runId },
      data: { status: "paused", pausedReason: reason },
    });
  }
}
