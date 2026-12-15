import type { SequenceSummary, SequenceStep, SequenceWithSteps, Channel } from "./sequence.entity";

export const SEQUENCE_REPOSITORY = Symbol("SequenceRepository");

export interface CreateSequenceData {
  businessId: string;
  name: string;
  relationshipTierId?: string | null;
  /** Set only for a business's first follow-up so every business has exactly one default. */
  isDefault?: boolean;
}

export interface UpdateSequenceData {
  name?: string;
  isActive?: boolean;
  relationshipTierId?: string | null;
}

export interface CreateStepData {
  templateId?: string | null;
  stepOrder: number;
  delayDays: number;
  channel: Channel;
  subjectTemplate?: string | null;
  bodyTemplate: string;
  smsBodyTemplate?: string | null;
  isOwnerAlert?: boolean;
  includePaymentLink?: boolean;
}

export interface UpdateStepData {
  templateId?: string | null;
  stepOrder?: number;
  delayDays?: number;
  channel?: Channel;
  subjectTemplate?: string | null;
  bodyTemplate?: string;
  smsBodyTemplate?: string | null;
  isOwnerAlert?: boolean;
  includePaymentLink?: boolean;
}

export interface ReplaceSequenceData {
  name: string;
  relationshipTierId?: string | null;
  steps: CreateStepData[];
}

export interface SequenceRepository {
  findAllByBusiness(businessId: string): Promise<SequenceSummary[]>;
  findById(id: string, businessId: string): Promise<SequenceWithSteps | null>;
  create(data: CreateSequenceData): Promise<SequenceSummary>;
  createWithSteps(data: CreateSequenceData & { steps: CreateStepData[] }): Promise<SequenceWithSteps>;
  update(id: string, businessId: string, data: UpdateSequenceData): Promise<SequenceSummary>;
  delete(id: string, businessId: string): Promise<void>;
  /** True only when this business's sequence exists and is its default (false for unknown / other-tenant ids). */
  isDefaultSequence(id: string, businessId: string): Promise<boolean>;
  /** True when the business already has a default follow-up. */
  hasDefault(businessId: string): Promise<boolean>;
  /**
   * Atomically unset the business's current default and set this one, under a business-row lock.
   * Throws SequenceNotFoundError if it is not this business's, and the CannotDefault* errors if it
   * is paused or has no steps (checked inside the lock).
   */
  setDefault(id: string, businessId: string): Promise<SequenceSummary>;
  isReferencedByTierOrCustomer(id: string, businessId: string): Promise<boolean>;
  /** True if any run (active or historical) references this sequence — blocks delete (FK Restrict). */
  hasRuns(id: string, businessId: string): Promise<boolean>;
  countByBusiness(businessId: string): Promise<number>;
  countActiveRuns(sequenceId: string, businessId: string): Promise<number>;
  replaceSteps(id: string, businessId: string, data: ReplaceSequenceData): Promise<SequenceWithSteps>;
  addStep(sequenceId: string, businessId: string, data: CreateStepData): Promise<SequenceStep>;
  updateStep(stepId: string, sequenceId: string, businessId: string, data: UpdateStepData): Promise<SequenceStep>;
  deleteStep(stepId: string, sequenceId: string, businessId: string): Promise<void>;
  reorderSteps(sequenceId: string, businessId: string, stepOrders: Array<{ stepId: string; stepOrder: number }>): Promise<void>;
  findSenderName(businessId: string): Promise<string | null>;
  pauseActiveRuns(sequenceId: string, businessId: string): Promise<number>;
  resumeSequencePausedRuns(sequenceId: string, businessId: string): Promise<number>;
  stopRunsForCustomerOnSequence(sequenceId: string, businessId: string, customerId: string): Promise<number>;
  clearCustomerOverrideIfPointsHere(sequenceId: string, businessId: string, customerId: string): Promise<boolean>;
}
