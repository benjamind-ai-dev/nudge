import { Inject, Injectable } from "@nestjs/common";
import { PrismaClient, entitledBusinessWhere } from "@nudge/database";
import { NO_AUTO_RESTART_STOPPED_REASONS, SEQUENCE_RUN_STATUSES } from "@nudge/shared";
import { PRISMA_CLIENT } from "../../../common/database/database.module";
import { findDeadAddressInvoiceIds } from "../../../common/database/dead-address-customers";
import type {
  OverdueInvoicePage,
  OverdueInvoiceRow,
  SequenceFirstStep,
  SequenceTriggerRepository,
} from "../domain/sequence-trigger.repository";

@Injectable()
export class PrismaSequenceTriggerRepository implements SequenceTriggerRepository {
  constructor(
    @Inject(PRISMA_CLIENT) private readonly prisma: PrismaClient,
  ) {}

  async findOverdueInvoicesWithoutRun(
    limit: number,
    offset: number,
  ): Promise<OverdueInvoicePage> {
    const rows = await this.prisma.invoice.findMany({
      where: {
        status: "overdue",
        sequenceRuns: {
          none: {
            OR: [
              { status: { in: [SEQUENCE_RUN_STATUSES.ACTIVE, SEQUENCE_RUN_STATUSES.PAUSED] } },
              { stoppedReason: { in: [...NO_AUTO_RESTART_STOPPED_REASONS] } },
            ],
          },
        },
        business: {
          ...entitledBusinessWhere(),
          connections: {
            some: { status: "connected" },
          },
        },
      },
      select: {
        id: true,
        invoiceNumber: true,
        customerId: true,
        dueDate: true,
        businessId: true,
        customer: {
          select: {
            sequenceId: true,
            sequence: {
              select: { isActive: true },
            },
            relationshipTier: {
              select: {
                sequenceId: true,
                sequence: { select: { isActive: true, businessId: true } },
              },
            },
          },
        },
        business: {
          select: {
            timezone: true,
            sequences: {
              where: { isDefault: true },
              select: { id: true, isActive: true },
              take: 1,
            },
          },
        },
      },
      take: limit,
      skip: offset,
      orderBy: { dueDate: "asc" },
    });

    // Don't re-enroll a customer whose current address is dead (hard bounce / complaint).
    const dead = await findDeadAddressInvoiceIds(
      this.prisma,
      rows.map((row) => row.id),
    );

    const invoices: OverdueInvoiceRow[] = rows
      .filter((row) => !dead.has(row.id))
      .map((row) => ({
        invoiceId: row.id,
        invoiceNumber: row.invoiceNumber,
        customerId: row.customerId,
        customerSequenceId: row.customer.sequenceId,
        customerSequenceIsActive: row.customer.sequence?.isActive ?? null,
        // Only a tier sequence in the same business counts.
        customerTierSequenceId:
          row.customer.relationshipTier?.sequence?.businessId === row.businessId
            ? row.customer.relationshipTier.sequenceId
            : null,
        customerTierSequenceIsActive:
          row.customer.relationshipTier?.sequence?.businessId === row.businessId
            ? row.customer.relationshipTier.sequence.isActive
            : null,
        businessDefaultSequenceId: row.business.sequences[0]?.id ?? null,
        businessDefaultSequenceIsActive: row.business.sequences[0]?.isActive ?? null,
        dueDate: row.dueDate,
        businessId: row.businessId,
        businessTimezone: row.business.timezone,
      }));

    return { invoices, fetched: rows.length, deadAddressSkipped: dead.size };
  }

  async findSequenceFirstStep(sequenceId: string): Promise<SequenceFirstStep | null> {
    const step = await this.prisma.sequenceStep.findFirst({
      where: { sequenceId },
      select: { id: true, delayDays: true },
      orderBy: { stepOrder: "asc" },
    });
    return step ? { firstStepId: step.id, firstStepDelayDays: step.delayDays } : null;
  }

  async createSequenceRun(data: {
    invoiceId: string;
    businessId: string;
    sequenceId: string;
    currentStepId: string;
    status: "active";
    nextSendAt: Date;
    startedAt: Date;
  }): Promise<{ created: boolean; runId: string | null }> {
    try {
      const run = await this.prisma.$transaction(async (tx) => {
        // Tenant-scoped lookup: findFirst with both id and businessId ensures we
        // can't accidentally read an invoice from another business if a job
        // payload is mis-routed.
        const invoice = await tx.invoice.findFirst({
          where: {
            id: data.invoiceId,
            businessId: data.businessId,
            business: entitledBusinessWhere(),
          },
          select: { status: true },
        });

        if (
          !invoice ||
          (invoice.status !== "open" &&
            invoice.status !== "overdue" &&
            invoice.status !== "partial")
        ) {
          return null;
        }

        const existing = await tx.sequenceRun.findFirst({
          where: {
            invoiceId: data.invoiceId,
            status: { in: [SEQUENCE_RUN_STATUSES.ACTIVE, SEQUENCE_RUN_STATUSES.PAUSED] },
          },
          select: { id: true },
        });

        if (existing) return null;

        return tx.sequenceRun.create({
          data: {
            invoiceId: data.invoiceId,
            sequenceId: data.sequenceId,
            currentStepId: data.currentStepId,
            status: data.status,
            nextSendAt: data.nextSendAt,
            startedAt: data.startedAt,
          },
          select: { id: true },
        });
      });

      return run ? { created: true, runId: run.id } : { created: false, runId: null };
    } catch (error) {
      if (error instanceof Error && error.message.includes("Unique constraint")) {
        return { created: false, runId: null };
      }
      throw error;
    }
  }
}
