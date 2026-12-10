import { Inject, Injectable } from "@nestjs/common";
import { PrismaClient } from "@nudge/database";
import { SEQUENCE_RUN_STATUSES, type StoppedReason } from "@nudge/shared";
import { PRISMA_CLIENT } from "../../../common/database/database.module";
import type { PrismaTransactionClient } from "../../../common/database/prisma-tx";
import type { SequenceRunRepository } from "../domain/repositories";

@Injectable()
export class PrismaSequenceRunRepository implements SequenceRunRepository {
  constructor(@Inject(PRISMA_CLIENT) private readonly prisma: PrismaClient) {}

  async rescheduleOverdueActiveRuns(
    businessId: string,
    provider: string,
    overdueBefore: Date,
    resumeAt: Date,
  ): Promise<number> {
    const result = await this.prisma.sequenceRun.updateMany({
      where: {
        status: SEQUENCE_RUN_STATUSES.ACTIVE,
        nextSendAt: { lt: overdueBefore },
        invoice: { businessId, provider },
      },
      data: { nextSendAt: resumeAt },
    });
    return result.count;
  }

  /**
   * Stops every active|paused sequence_run for an invoice. Two queries inside
   * the caller's transaction:
   * 1. findMany to capture the IDs (so the caller can log them).
   * 2. updateMany to flip status/stoppedReason/completedAt atomically.
   *
   * The partial unique index `idx_one_active_run_per_invoice` on
   * `sequence_runs(invoice_id) WHERE status IN ('active','paused')` keeps the
   * findMany cheap and guarantees at most one row will match in production.
   * Returns [] when no runs are active or paused.
   */
  async stopActiveRunsForInvoice(
    tx: PrismaTransactionClient,
    invoiceId: string,
    reason: StoppedReason,
    completedAt: Date,
  ): Promise<string[]> {
    const runs = await tx.sequenceRun.findMany({
      where: {
        invoiceId,
        status: {
          in: [SEQUENCE_RUN_STATUSES.ACTIVE, SEQUENCE_RUN_STATUSES.PAUSED],
        },
      },
      select: { id: true },
    });
    if (runs.length === 0) return [];

    const ids = runs.map((r) => r.id);
    await tx.sequenceRun.updateMany({
      where: { id: { in: ids } },
      data: {
        status: SEQUENCE_RUN_STATUSES.STOPPED,
        stoppedReason: reason,
        completedAt,
      },
    });
    return ids;
  }
}
