import { Inject, Injectable } from "@nestjs/common";
import { PrismaClient, entitledBusinessWhere } from "@nudge/database";
import {
  NO_AUTO_RESTART_STOPPED_REASONS,
  SEQUENCE_RUN_STATUSES,
} from "@nudge/shared";
import { PRISMA_CLIENT } from "../../../common/database/database.module";
import { findDeadAddressInvoiceIds } from "../../../common/database/dead-address-customers";
import type {
  DaysRecalcRepository,
  RecalcOutcome,
  TransitionedInvoice,
} from "../domain/days-recalc.repository";

interface TransitioningRow {
  id: string;
  invoice_number: string | null;
}

@Injectable()
export class PrismaDaysRecalcRepository implements DaysRecalcRepository {
  constructor(@Inject(PRISMA_CLIENT) private readonly prisma: PrismaClient) {}

  async recalculate(): Promise<RecalcOutcome> {
    return this.prisma.$transaction(async (tx) => {
      const transitioning = await tx.$queryRaw<TransitioningRow[]>`
        SELECT id, invoice_number
        FROM invoices
        WHERE status = 'open' AND CURRENT_DATE > due_date
      `;

      const updatedCount = await tx.$executeRaw`
        UPDATE invoices
        SET days_overdue = GREATEST(0, CURRENT_DATE - due_date),
            status = CASE
              WHEN status = 'open' AND CURRENT_DATE > due_date THEN 'overdue'
              ELSE status
            END,
            updated_at = NOW()
        WHERE status IN ('open', 'overdue', 'partial')
      `;

      return {
        updatedCount: Number(updatedCount),
        transitioned: transitioning.map((row) => ({
          invoiceId: row.id,
          invoiceNumber: row.invoice_number,
        })),
      };
    });
  }

  async findInvoicesWithoutActiveSequenceRun(
    invoiceIds: string[],
  ): Promise<TransitionedInvoice[]> {
    if (invoiceIds.length === 0) return [];

    const rows = await this.prisma.invoice.findMany({
      where: {
        id: { in: invoiceIds },
        business: entitledBusinessWhere(),
        sequenceRuns: {
          none: {
            OR: [
              { status: { in: [SEQUENCE_RUN_STATUSES.ACTIVE, SEQUENCE_RUN_STATUSES.PAUSED] } },
              { stoppedReason: { in: [...NO_AUTO_RESTART_STOPPED_REASONS] } },
            ],
          },
        },
      },
      select: { id: true, invoiceNumber: true },
    });

    // Same rule as the sequence trigger: a dead current address is not picked up.
    const dead = await findDeadAddressInvoiceIds(
      this.prisma,
      rows.map((row) => row.id),
    );

    return rows
      .filter((row) => !dead.has(row.id))
      .map((row) => ({
        invoiceId: row.id,
        invoiceNumber: row.invoiceNumber,
      }));
  }
}
