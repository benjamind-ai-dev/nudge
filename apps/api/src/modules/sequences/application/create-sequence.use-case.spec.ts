import { PLAN_LIMITS } from "@nudge/shared";
import { CreateSequenceUseCase } from "./create-sequence.use-case";
import type { SequenceRepository } from "../domain/sequence.repository";
import type { RelationshipTierRepository } from "../../relationship-tiers/domain/relationship-tier.repository";
import type { SequenceWithSteps, SequenceSummary } from "../domain/sequence.entity";
import {
  SequenceLimitReachedError,
  StepLimitReachedError,
  InvalidStepOrderError,
} from "../domain/sequence.errors";
import { RelationshipTierNotFoundError } from "../../relationship-tiers/domain/relationship-tier.errors";
import type { EntitlementsService } from "../../../common/entitlements/entitlements.service";

const makeEntitlements = (
  over: Partial<EntitlementsService> = {},
): EntitlementsService =>
  ({
    limitsForAccount: jest.fn().mockResolvedValue(PLAN_LIMITS.growth),
    limitsForBusiness: jest.fn().mockResolvedValue(PLAN_LIMITS.growth),
    seatUsage: jest.fn().mockResolvedValue(1),
    ...over,
  }) as unknown as EntitlementsService;

const mkSummary = (over: Partial<SequenceSummary> = {}): SequenceSummary => ({
  id: "seq-1",
  businessId: "biz-1",
  name: "Follow-Up",
  isActive: true,
  stepCount: 0,
  activeRuns: 0,
  inUse: false,
  inUseReason: null,
  isDefault: false,
  customerCount: 0,
  relationshipTier: null,
  createdAt: new Date("2026-01-01"),
  updatedAt: new Date("2026-01-01"),
  ...over,
});

const mkWithSteps = (over: Partial<SequenceWithSteps> = {}): SequenceWithSteps => ({
  ...mkSummary(),
  steps: [],
  ...over,
});

const mkStep = (stepOrder: number) => ({
  stepOrder,
  delayDays: 1,
  channel: "email" as const,
  subjectTemplate: "Subject",
  bodyTemplate: "Body",
  smsBodyTemplate: null as string | null,
  isOwnerAlert: false,
  includePaymentLink: false,
});

const createMockRepo = (overrides: Partial<SequenceRepository> = {}): SequenceRepository => ({
  findAllByBusiness: jest.fn().mockResolvedValue([]),
  findById: jest.fn(),
  create: jest.fn().mockResolvedValue(mkSummary()),
  update: jest.fn(),
  delete: jest.fn(),
  isReferencedByTierOrCustomer: jest.fn(),
  hasRuns: jest.fn().mockResolvedValue(false),
  addStep: jest.fn(),
  updateStep: jest.fn(),
  deleteStep: jest.fn(),
  reorderSteps: jest.fn(),
  countActiveRuns: jest.fn().mockResolvedValue(0),
  countByBusiness: jest.fn().mockResolvedValue(0),
  replaceSteps: jest.fn().mockResolvedValue(mkWithSteps()),
  findSenderName: jest.fn().mockResolvedValue("Sender"),
  createWithSteps: jest.fn().mockResolvedValue(mkWithSteps()),
  pauseActiveRuns: jest.fn().mockResolvedValue(0),
  resumeSequencePausedRuns: jest.fn().mockResolvedValue(0),
  stopRunsForCustomerOnSequence: jest.fn().mockResolvedValue(0),
  clearCustomerOverrideIfPointsHere: jest.fn().mockResolvedValue(false),
  setDefault: jest.fn(),
  isDefaultSequence: jest.fn().mockResolvedValue(false),
  hasDefault: jest.fn().mockResolvedValue(false),
  ...overrides,
});

const createMockTierRepo = (overrides: Partial<RelationshipTierRepository> = {}): RelationshipTierRepository => ({
  findAllByBusiness: jest.fn().mockResolvedValue([{ id: "tier-1", businessId: "biz-1" }]),
  findById: jest.fn(),
  nameExistsInBusiness: jest.fn(),
  countByBusiness: jest.fn(),
  create: jest.fn(),
  update: jest.fn(),
  hasActiveSequenceRuns: jest.fn(),
  delete: jest.fn(),
  ...overrides,
});

describe("CreateSequenceUseCase", () => {
  it("creates a sequence with no steps when only name is provided", async () => {
    const repo = createMockRepo();
    const tierRepo = createMockTierRepo();
    const useCase = new CreateSequenceUseCase(repo, tierRepo, makeEntitlements());

    const result = await useCase.execute("biz-1", { name: "Simple" });

    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ businessId: "biz-1", name: "Simple" }));
    expect(result).toMatchObject({ name: "Follow-Up" });
  });

  it("creates a follow-up with steps as the default when the business has no default yet", async () => {
    const repo = createMockRepo({ hasDefault: jest.fn().mockResolvedValue(false) });
    const useCase = new CreateSequenceUseCase(repo, createMockTierRepo(), makeEntitlements());

    await useCase.execute("biz-1", { name: "First", steps: [mkStep(1)] });

    expect(repo.hasDefault).toHaveBeenCalledWith("biz-1");
    expect(repo.createWithSteps).toHaveBeenCalledWith(expect.objectContaining({ isDefault: true }));
  });

  it("does not make an empty (no steps) follow-up the default", async () => {
    const repo = createMockRepo({ hasDefault: jest.fn().mockResolvedValue(false) });
    const useCase = new CreateSequenceUseCase(repo, createMockTierRepo(), makeEntitlements());

    await useCase.execute("biz-1", { name: "Empty" });

    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ isDefault: false }));
  });

  it("does not make a new follow-up the default when the business already has one", async () => {
    const repo = createMockRepo({ hasDefault: jest.fn().mockResolvedValue(true) });
    const useCase = new CreateSequenceUseCase(repo, createMockTierRepo(), makeEntitlements());

    await useCase.execute("biz-1", { name: "Second" });
    await useCase.execute("biz-1", { name: "Third", steps: [mkStep(1)] });

    expect(repo.create).toHaveBeenCalledWith(expect.objectContaining({ isDefault: false }));
    expect(repo.createWithSteps).toHaveBeenCalledWith(expect.objectContaining({ isDefault: false }));
  });

  it("creates a sequence with steps when steps are provided", async () => {
    const resultWithSteps = mkWithSteps({ steps: [{ id: "s1", templateId: null, stepOrder: 1, delayDays: 1, channel: "email", subjectTemplate: null, bodyTemplate: "Body", smsBodyTemplate: null, isOwnerAlert: false, includePaymentLink: false, createdAt: new Date(), updatedAt: new Date() }] });
    const repo = createMockRepo({ createWithSteps: jest.fn().mockResolvedValue(resultWithSteps) });
    const tierRepo = createMockTierRepo();
    const useCase = new CreateSequenceUseCase(repo, tierRepo, makeEntitlements());

    const result = await useCase.execute("biz-1", {
      name: "With Steps",
      steps: [mkStep(1)],
    });

    expect(repo.createWithSteps).toHaveBeenCalled();
    expect(result).toMatchObject({ steps: expect.arrayContaining([expect.objectContaining({ stepOrder: 1 })]) });
  });

  it("rejects with SequenceLimitReachedError when business is at its plan sequence cap", async () => {
    const repo = createMockRepo({ countByBusiness: jest.fn().mockResolvedValue(10) });
    const tierRepo = createMockTierRepo();
    // growth cap = 10
    const useCase = new CreateSequenceUseCase(repo, tierRepo, makeEntitlements());

    await expect(useCase.execute("biz-1", { name: "Eleventh", steps: [mkStep(1)] })).rejects.toThrow(SequenceLimitReachedError);
  });

  it("enforces the starter cap (2 sequences per business)", async () => {
    const repo = createMockRepo({ countByBusiness: jest.fn().mockResolvedValue(2) });
    const tierRepo = createMockTierRepo();
    const entitlements = makeEntitlements({
      limitsForBusiness: jest.fn().mockResolvedValue(PLAN_LIMITS.starter),
    });
    const useCase = new CreateSequenceUseCase(repo, tierRepo, entitlements);

    await expect(useCase.execute("biz-1", { name: "Third" })).rejects.toThrow(SequenceLimitReachedError);
  });

  it("rejects with StepLimitReachedError when more than 10 steps are provided", async () => {
    const repo = createMockRepo();
    const tierRepo = createMockTierRepo();
    const useCase = new CreateSequenceUseCase(repo, tierRepo, makeEntitlements());

    const steps = Array.from({ length: 11 }, (_, i) => mkStep(i + 1));
    await expect(useCase.execute("biz-1", { name: "Test", steps })).rejects.toThrow(StepLimitReachedError);
  });

  it("rejects with InvalidStepOrderError when step order is not sequential starting at 1", async () => {
    const repo = createMockRepo();
    const tierRepo = createMockTierRepo();
    const useCase = new CreateSequenceUseCase(repo, tierRepo, makeEntitlements());

    await expect(
      useCase.execute("biz-1", { name: "Test", steps: [mkStep(2)] }),
    ).rejects.toThrow(InvalidStepOrderError);
  });

  it("rejects with RelationshipTierNotFoundError when tier does not belong to business", async () => {
    const repo = createMockRepo();
    const tierRepo = createMockTierRepo({
      findAllByBusiness: jest.fn().mockResolvedValue([{ id: "tier-2", businessId: "biz-1" }]),
    });
    const useCase = new CreateSequenceUseCase(repo, tierRepo, makeEntitlements());

    await expect(
      useCase.execute("biz-1", {
        name: "Test",
        relationshipTierId: "tier-999",
        steps: [mkStep(1)],
      }),
    ).rejects.toThrow(RelationshipTierNotFoundError);
  });
});
