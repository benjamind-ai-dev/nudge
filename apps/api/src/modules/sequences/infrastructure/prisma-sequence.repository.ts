import { Inject, Injectable } from "@nestjs/common";
import { PrismaClient } from "@nudge/database";
import { SEQUENCE_RUN_STATUSES, PAUSED_REASONS, STOPPED_REASONS } from "@nudge/shared";
import { PRISMA_CLIENT } from "../../../common/database/database.module";
import type {
  SequenceRepository,
  CreateSequenceData,
  UpdateSequenceData,
  CreateStepData,
  UpdateStepData,
  ReplaceSequenceData,
} from "../domain/sequence.repository";
import type { SequenceSummary, SequenceStep, SequenceWithSteps } from "../domain/sequence.entity";
import {
  CannotDefaultEmptySequenceError,
  CannotDefaultPausedSequenceError,
  DefaultSequenceCannotBeDeletedError,
  SequenceInUseError,
  SequenceNotFoundError,
  SequenceStepNotFoundError,
} from "../domain/sequence.errors";

const STEP_SELECT = {
  id: true,
  templateId: true,
  stepOrder: true,
  delayDays: true,
  channel: true,
  subjectTemplate: true,
  bodyTemplate: true,
  smsBodyTemplate: true,
  isOwnerAlert: true,
  includePaymentLink: true,
  createdAt: true,
  updatedAt: true,
} as const;

// RelationshipTier has a sortOrder field — sort by sortOrder ASC NULLS LAST, then name ASC
const SUMMARY_SELECT = {
  id: true,
  businessId: true,
  name: true,
  isActive: true,
  isDefault: true,
  createdAt: true,
  updatedAt: true,
  _count: {
    select: {
      steps: true,
      runs: { where: { status: SEQUENCE_RUN_STATUSES.ACTIVE } },
      tiersUsingAsDefault: true,
      // Only active customers count towards the number shown on the follow-up.
      customersUsingAsOverride: { where: { isActive: true } },
    },
  },
  // Existence check for "assigned": any customer (active or not) blocks deletion.
  customersUsingAsOverride: { select: { id: true }, take: 1 },
  runs: { select: { id: true }, take: 1 },
  relationshipTier: {
    select: { id: true, name: true },
  },
} as const;

function toStep(row: {
  id: string;
  templateId: string | null;
  stepOrder: number;
  delayDays: number;
  channel: string;
  subjectTemplate: string | null;
  bodyTemplate: string;
  smsBodyTemplate: string | null;
  isOwnerAlert: boolean;
  includePaymentLink: boolean;
  createdAt: Date;
  updatedAt: Date;
}): SequenceStep {
  return {
    id: row.id,
    templateId: row.templateId,
    stepOrder: row.stepOrder,
    delayDays: row.delayDays,
    channel: row.channel as SequenceStep["channel"],
    subjectTemplate: row.subjectTemplate,
    bodyTemplate: row.bodyTemplate,
    smsBodyTemplate: row.smsBodyTemplate,
    isOwnerAlert: row.isOwnerAlert,
    includePaymentLink: row.includePaymentLink,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function toSummary(row: {
  id: string;
  businessId: string;
  name: string;
  isActive: boolean;
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
  _count: { steps: number; runs: number; tiersUsingAsDefault: number; customersUsingAsOverride: number };
  runs: { id: string }[];
  customersUsingAsOverride: { id: string }[];
  relationshipTier: { id: string; name: string } | null;
}): SequenceSummary {
  const activeRuns = row._count.runs;
  const hasAnyRun = row.runs.length > 0;
  const assigned = row._count.tiersUsingAsDefault > 0 || row.customersUsingAsOverride.length > 0;
  const inUseReason: SequenceSummary["inUseReason"] =
    activeRuns > 0 ? "running" : assigned ? "assigned" : hasAnyRun ? "history" : null;
  return {
    id: row.id,
    businessId: row.businessId,
    name: row.name,
    isActive: row.isActive,
    isDefault: row.isDefault,
    customerCount: row._count.customersUsingAsOverride,
    stepCount: row._count.steps,
    activeRuns,
    inUse: inUseReason !== null,
    inUseReason,
    relationshipTier: row.relationshipTier
      ? { id: row.relationshipTier.id, name: row.relationshipTier.name }
      : null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: unknown }).code === "P2002";
}

/**
 * Two creates racing on a business with no sequences can both ask to be the default; the
 * partial unique index lets one win. The loser retries as a normal (non-default) follow-up.
 */
async function withDefaultFallback<T>(
  isDefault: boolean | undefined,
  run: (isDefault: boolean | undefined) => Promise<T>,
): Promise<T> {
  try {
    return await run(isDefault);
  } catch (error) {
    if (isDefault === true && isUniqueViolation(error)) return run(false);
    throw error;
  }
}

@Injectable()
export class PrismaSequenceRepository implements SequenceRepository {
  constructor(@Inject(PRISMA_CLIENT) private readonly prisma: PrismaClient) {}

  async findAllByBusiness(businessId: string): Promise<SequenceSummary[]> {
    const rows = await this.prisma.sequence.findMany({
      where: { businessId },
      select: SUMMARY_SELECT,
      // Sort by relationship tier sortOrder ASC NULLS LAST, then name ASC
      orderBy: [
        { relationshipTier: { sortOrder: "asc" } },
        { name: "asc" },
      ],
    });
    return rows.map(toSummary);
  }

  async findById(id: string, businessId: string): Promise<SequenceWithSteps | null> {
    const row = await this.prisma.sequence.findFirst({
      where: { id, businessId },
      select: {
        ...SUMMARY_SELECT,
        steps: { select: STEP_SELECT, orderBy: { stepOrder: "asc" } },
      },
    });
    if (!row) return null;
    return {
      ...toSummary(row),
      steps: row.steps.map(toStep),
    };
  }

  async create(data: CreateSequenceData): Promise<SequenceSummary> {
    const row = await withDefaultFallback(data.isDefault, (isDefault) =>
      this.prisma.sequence.create({
        data: {
          businessId: data.businessId,
          name: data.name,
          ...(isDefault === true && { isDefault: true }),
          ...(data.relationshipTierId !== undefined && { relationshipTierId: data.relationshipTierId }),
        },
        select: SUMMARY_SELECT,
      }),
    );
    return toSummary(row);
  }

  async createWithSteps(data: CreateSequenceData & { steps: CreateStepData[] }): Promise<SequenceWithSteps> {
    const row = await withDefaultFallback(data.isDefault, (isDefault) =>
      this.prisma.sequence.create({
        data: {
          businessId: data.businessId,
          name: data.name,
          ...(isDefault === true && { isDefault: true }),
          ...(data.relationshipTierId !== undefined && { relationshipTierId: data.relationshipTierId }),
          steps: {
            create: data.steps.map((s) => ({
              templateId: s.templateId ?? null,
              stepOrder: s.stepOrder,
              delayDays: s.delayDays,
              channel: s.channel,
              subjectTemplate: s.subjectTemplate ?? null,
              bodyTemplate: s.bodyTemplate,
              smsBodyTemplate: s.smsBodyTemplate ?? null,
              isOwnerAlert: s.isOwnerAlert ?? false,
              includePaymentLink: s.includePaymentLink ?? true,
            })),
          },
        },
        select: {
          ...SUMMARY_SELECT,
          steps: { select: STEP_SELECT, orderBy: { stepOrder: "asc" } },
        },
      }),
    );
    return {
      ...toSummary(row),
      steps: row.steps.map(toStep),
    };
  }

  async countByBusiness(businessId: string): Promise<number> {
    return this.prisma.sequence.count({ where: { businessId } });
  }

  async countActiveRuns(sequenceId: string, businessId: string): Promise<number> {
    return this.prisma.sequenceRun.count({
      where: { sequenceId, status: SEQUENCE_RUN_STATUSES.ACTIVE, sequence: { businessId } },
    });
  }

  async hasRuns(id: string, businessId: string): Promise<boolean> {
    // Any run (active or historical) — SequenceRun.sequence is onDelete: Restrict,
    // so deleting a sequence with runs fails at the DB. Block it with a clear error.
    const count = await this.prisma.sequenceRun.count({
      where: { sequenceId: id, sequence: { businessId } },
    });
    return count > 0;
  }

  async replaceSteps(id: string, businessId: string, data: ReplaceSequenceData): Promise<SequenceWithSteps> {
    const existing = await this.prisma.sequence.findFirst({ where: { id, businessId }, select: { id: true } });
    if (!existing) throw new SequenceNotFoundError(id);

    const row = await this.prisma.$transaction(async (tx) => {
      await tx.sequenceStep.deleteMany({ where: { sequenceId: id } });
      return tx.sequence.update({
        where: { id },
        data: {
          name: data.name,
          ...(data.relationshipTierId !== undefined && { relationshipTierId: data.relationshipTierId }),
          steps: {
            create: data.steps.map((s) => ({
              templateId: s.templateId ?? null,
              stepOrder: s.stepOrder,
              delayDays: s.delayDays,
              channel: s.channel,
              subjectTemplate: s.subjectTemplate ?? null,
              bodyTemplate: s.bodyTemplate,
              smsBodyTemplate: s.smsBodyTemplate ?? null,
              isOwnerAlert: s.isOwnerAlert ?? false,
              includePaymentLink: s.includePaymentLink ?? true,
            })),
          },
        },
        select: {
          ...SUMMARY_SELECT,
          steps: { select: STEP_SELECT, orderBy: { stepOrder: "asc" } },
        },
      });
    });

    return {
      ...toSummary(row),
      steps: row.steps.map(toStep),
    };
  }

  async findSenderName(businessId: string): Promise<string | null> {
    const row = await this.prisma.business.findFirst({
      where: { id: businessId },
      select: { senderName: true },
    });
    return row?.senderName ?? null;
  }

  async update(id: string, businessId: string, data: UpdateSequenceData): Promise<SequenceSummary> {
    const existing = await this.prisma.sequence.findFirst({ where: { id, businessId }, select: { id: true } });
    if (!existing) throw new SequenceNotFoundError(id);
    const row = await this.prisma.sequence.update({
      where: { id },
      data: {
        ...(data.name !== undefined && { name: data.name }),
        ...(data.isActive !== undefined && { isActive: data.isActive }),
        ...(data.relationshipTierId !== undefined && { relationshipTierId: data.relationshipTierId }),
      },
      select: SUMMARY_SELECT,
    });
    return toSummary(row);
  }

  async delete(id: string, businessId: string): Promise<void> {
    const existing = await this.prisma.sequence.findFirst({ where: { id, businessId }, select: { id: true } });
    if (!existing) throw new SequenceNotFoundError(id);
    // isDefault: false in the where clause so a default can never be deleted, even if it became
    // the default after the use case's check.
    const { count } = await this.prisma.sequence.deleteMany({ where: { id, businessId, isDefault: false } });
    if (count > 0) return;

    // Nothing deleted: re-read to tell "gone meanwhile" from "is the default" from "stopped being
    // the default mid-delete" (set-default moved it away between our check and the delete).
    const row = await this.prisma.sequence.findFirst({ where: { id, businessId }, select: { isDefault: true } });
    if (!row) throw new SequenceNotFoundError(id);
    if (row.isDefault) throw new DefaultSequenceCannotBeDeletedError(id);

    // Retry once; never return normally without having deleted the row.
    const retry = await this.prisma.sequence.deleteMany({
      where: { id, businessId, isDefault: false },
    });
    if (retry.count === 0) throw new SequenceInUseError(id);
  }

  async setDefault(id: string, businessId: string): Promise<SequenceSummary> {
    return this.prisma.$transaction(async (tx) => {
      // Serialize concurrent set-default calls for this business: the second waits for the
      // first to commit, then runs its own unset/set (last writer wins, no unique violation).
      await tx.$queryRaw`SELECT id FROM businesses WHERE id = ${businessId}::uuid FOR UPDATE`;
      const existing = await tx.sequence.findFirst({
        where: { id, businessId },
        select: { id: true, isActive: true, _count: { select: { steps: true } } },
      });
      if (!existing) throw new SequenceNotFoundError(id);
      // Re-checked under the lock: it may have been paused or emptied since the use case looked.
      if (!existing.isActive) throw new CannotDefaultPausedSequenceError(id);
      if (existing._count.steps === 0) throw new CannotDefaultEmptySequenceError(id);
      // Unset first: the partial unique index allows only one default per business.
      await tx.sequence.updateMany({
        where: { businessId, isDefault: true, id: { not: id } },
        data: { isDefault: false },
      });
      await tx.sequence.updateMany({ where: { id, businessId }, data: { isDefault: true } });
      const row = await tx.sequence.findFirst({ where: { id, businessId }, select: SUMMARY_SELECT });
      if (!row) throw new SequenceNotFoundError(id);
      return toSummary(row);
    });
  }

  async isDefaultSequence(id: string, businessId: string): Promise<boolean> {
    const row = await this.prisma.sequence.findFirst({
      where: { id, businessId },
      select: { isDefault: true },
    });
    return row?.isDefault === true;
  }

  async isReferencedByTierOrCustomer(id: string, businessId: string): Promise<boolean> {
    const [tierCount, customerCount] = await Promise.all([
      this.prisma.relationshipTier.count({ where: { sequenceId: id, businessId } }),
      this.prisma.customer.count({ where: { sequenceId: id, businessId } }),
    ]);
    return tierCount > 0 || customerCount > 0;
  }

  async addStep(sequenceId: string, businessId: string, data: CreateStepData): Promise<SequenceStep> {
    const seq = await this.prisma.sequence.findFirst({ where: { id: sequenceId, businessId }, select: { id: true } });
    if (!seq) throw new SequenceNotFoundError(sequenceId);
    const row = await this.prisma.sequenceStep.create({
      data: {
        sequenceId,
        templateId: data.templateId ?? null,
        stepOrder: data.stepOrder,
        delayDays: data.delayDays,
        channel: data.channel,
        subjectTemplate: data.subjectTemplate ?? null,
        bodyTemplate: data.bodyTemplate,
        smsBodyTemplate: data.smsBodyTemplate ?? null,
        isOwnerAlert: data.isOwnerAlert ?? false,
        ...(data.includePaymentLink !== undefined && { includePaymentLink: data.includePaymentLink }),
      },
      select: STEP_SELECT,
    });
    return toStep(row);
  }

  async updateStep(stepId: string, sequenceId: string, businessId: string, data: UpdateStepData): Promise<SequenceStep> {
    const seq = await this.prisma.sequence.findFirst({ where: { id: sequenceId, businessId }, select: { id: true } });
    if (!seq) throw new SequenceNotFoundError(sequenceId);
    const step = await this.prisma.sequenceStep.findFirst({ where: { id: stepId, sequenceId }, select: { id: true } });
    if (!step) throw new SequenceStepNotFoundError(stepId);
    // Update scoped by sequenceId to prevent cross-tenant mutations
    await this.prisma.sequenceStep.updateMany({
      where: { id: stepId, sequenceId },
      data: {
        ...(data.templateId !== undefined && { templateId: data.templateId }),
        ...(data.stepOrder !== undefined && { stepOrder: data.stepOrder }),
        ...(data.delayDays !== undefined && { delayDays: data.delayDays }),
        ...(data.channel !== undefined && { channel: data.channel }),
        ...(data.subjectTemplate !== undefined && { subjectTemplate: data.subjectTemplate }),
        ...(data.bodyTemplate !== undefined && { bodyTemplate: data.bodyTemplate }),
        ...(data.smsBodyTemplate !== undefined && { smsBodyTemplate: data.smsBodyTemplate }),
        ...(data.isOwnerAlert !== undefined && { isOwnerAlert: data.isOwnerAlert }),
        ...(data.includePaymentLink !== undefined && { includePaymentLink: data.includePaymentLink }),
      },
    });
    const updated = await this.prisma.sequenceStep.findFirst({
      where: { id: stepId, sequenceId },
      select: STEP_SELECT,
    });
    if (!updated) throw new SequenceStepNotFoundError(stepId);
    return toStep(updated);
  }

  async deleteStep(stepId: string, sequenceId: string, businessId: string): Promise<void> {
    const seq = await this.prisma.sequence.findFirst({ where: { id: sequenceId, businessId }, select: { id: true } });
    if (!seq) throw new SequenceNotFoundError(sequenceId);
    const step = await this.prisma.sequenceStep.findFirst({ where: { id: stepId, sequenceId }, select: { id: true } });
    if (!step) throw new SequenceStepNotFoundError(stepId);
    await this.prisma.sequenceStep.deleteMany({ where: { id: stepId, sequenceId } });
  }

  async reorderSteps(sequenceId: string, businessId: string, stepOrders: Array<{ stepId: string; stepOrder: number }>): Promise<void> {
    const seq = await this.prisma.sequence.findFirst({ where: { id: sequenceId, businessId }, select: { id: true } });
    if (!seq) throw new SequenceNotFoundError(sequenceId);
    // Use updateMany with sequenceId filter to enforce tenant isolation on each step
    await this.prisma.$transaction(
      stepOrders.map(({ stepId, stepOrder }) =>
        this.prisma.sequenceStep.updateMany({
          where: { id: stepId, sequenceId },
          data: { stepOrder },
        }),
      ),
    );
  }

  async pauseActiveRuns(sequenceId: string, businessId: string): Promise<number> {
    const result = await this.prisma.sequenceRun.updateMany({
      where: {
        sequenceId,
        status: SEQUENCE_RUN_STATUSES.ACTIVE,
        sequence: { businessId },
      },
      data: {
        status: SEQUENCE_RUN_STATUSES.PAUSED,
        pausedReason: PAUSED_REASONS.SEQUENCE_PAUSED,
      },
    });
    return result.count;
  }

  async resumeSequencePausedRuns(sequenceId: string, businessId: string): Promise<number> {
    const result = await this.prisma.sequenceRun.updateMany({
      where: {
        sequenceId,
        status: SEQUENCE_RUN_STATUSES.PAUSED,
        pausedReason: PAUSED_REASONS.SEQUENCE_PAUSED,
        sequence: { businessId },
      },
      data: {
        status: SEQUENCE_RUN_STATUSES.ACTIVE,
        pausedReason: null,
      },
    });
    return result.count;
  }

  async stopRunsForCustomerOnSequence(sequenceId: string, businessId: string, customerId: string): Promise<number> {
    // SequenceRun has no direct customerId — customer is reached via invoice.customerId
    const result = await this.prisma.sequenceRun.updateMany({
      where: {
        sequenceId,
        status: { in: [SEQUENCE_RUN_STATUSES.ACTIVE, SEQUENCE_RUN_STATUSES.PAUSED] },
        sequence: { businessId },
        invoice: { customerId },
      },
      data: {
        status: SEQUENCE_RUN_STATUSES.STOPPED,
        stoppedReason: STOPPED_REASONS.MANUALLY_STOPPED,
        completedAt: new Date(),
      },
    });
    return result.count;
  }

  async clearCustomerOverrideIfPointsHere(sequenceId: string, businessId: string, customerId: string): Promise<boolean> {
    // Explicitly verify the customer belongs to this business AND its override
    // points at this sequence before mutating — no cross-tenant write.
    const owned = await this.prisma.customer.findFirst({
      where: { id: customerId, businessId, sequenceId },
      select: { id: true },
    });
    if (!owned) return false;
    await this.prisma.customer.update({
      where: { id: owned.id },
      data: { sequenceId: null },
    });
    return true;
  }
}
