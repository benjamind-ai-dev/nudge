import { TriggerSequencesUseCase } from "./trigger-sequences.use-case";
import type {
  SequenceTriggerRepository,
  OverdueInvoiceRow,
} from "../domain/sequence-trigger.repository";

const NOW = new Date("2026-04-21T14:00:00Z");

const mkInvoice = (over: Partial<OverdueInvoiceRow> = {}): OverdueInvoiceRow => ({
  invoiceId: "inv-1",
  invoiceNumber: "INV-001",
  customerId: "cust-1",
  customerSequenceId: null,
  customerSequenceIsActive: null,
  customerTierSequenceId: null,
  customerTierSequenceIsActive: null,
  businessDefaultSequenceId: "seq-1",
  businessDefaultSequenceIsActive: true,
  dueDate: new Date("2026-04-15"),
  businessId: "biz-1",
  businessTimezone: "America/New_York",
  ...over,
});

const page = (invoices: OverdueInvoiceRow[], deadAddressSkipped = 0) => ({
  invoices,
  fetched: invoices.length + deadAddressSkipped,
  deadAddressSkipped,
});

const createMockRepo = (
  overrides: Partial<SequenceTriggerRepository> = {},
): SequenceTriggerRepository => ({
  findOverdueInvoicesWithoutRun: jest.fn().mockResolvedValue(page([])),
  findSequenceFirstStep: jest.fn().mockResolvedValue({ firstStepId: "step-1", firstStepDelayDays: 0 }),
  createSequenceRun: jest.fn().mockResolvedValue({ created: true, runId: "run-1" }),
  ...overrides,
});

describe("TriggerSequencesUseCase", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("uses the customer override when set and active", async () => {
    const invoice = mkInvoice({
      customerSequenceId: "direct-seq",
      customerSequenceIsActive: true,
      businessDefaultSequenceId: "default-seq",
    });
    const repo = createMockRepo({
      findOverdueInvoicesWithoutRun: jest.fn().mockResolvedValue(page([invoice])),
    });

    await new TriggerSequencesUseCase(repo).execute();

    expect(repo.findSequenceFirstStep).toHaveBeenCalledWith("direct-seq");
  });

  it("uses the business default follow-up when the customer has no override", async () => {
    const invoice = mkInvoice({
      customerSequenceId: null,
      businessDefaultSequenceId: "default-seq",
      businessDefaultSequenceIsActive: true,
    });
    const repo = createMockRepo({
      findOverdueInvoicesWithoutRun: jest.fn().mockResolvedValue(page([invoice])),
    });

    await new TriggerSequencesUseCase(repo).execute();

    expect(repo.findSequenceFirstStep).toHaveBeenCalledWith("default-seq");
  });

  it("skips with no_active_sequence when there is no override and no default (not enrolled)", async () => {
    const invoice = mkInvoice({
      customerSequenceId: null,
      businessDefaultSequenceId: null,
      businessDefaultSequenceIsActive: null,
    });
    const repo = createMockRepo({
      findOverdueInvoicesWithoutRun: jest.fn().mockResolvedValue(page([invoice])),
    });

    const result = await new TriggerSequencesUseCase(repo).execute();

    expect(result.skipped).toEqual([{ invoiceId: "inv-1", reason: "no_active_sequence" }]);
    expect(repo.createSequenceRun).not.toHaveBeenCalled();
  });

  it("skips invoice with no_steps when sequence exists but has no steps", async () => {
    const invoice = mkInvoice();

    const repo = createMockRepo({
      findOverdueInvoicesWithoutRun: jest.fn().mockResolvedValue(page([invoice])),
      findSequenceFirstStep: jest.fn().mockResolvedValue(null),
    });

    const useCase = new TriggerSequencesUseCase(repo);
    const result = await useCase.execute();

    expect(result.skipped).toHaveLength(1);
    expect(result.skipped[0].reason).toBe("no_steps");
    expect(repo.createSequenceRun).not.toHaveBeenCalled();
  });

  it("creates sequence run with correct data", async () => {
    const invoice = mkInvoice();

    const repo = createMockRepo({
      findOverdueInvoicesWithoutRun: jest.fn().mockResolvedValue(page([invoice])),
      findSequenceFirstStep: jest.fn().mockResolvedValue({ firstStepId: "step-1", firstStepDelayDays: 0 }),
      createSequenceRun: jest.fn().mockResolvedValue({ created: true, runId: "run-1" }),
    });

    const useCase = new TriggerSequencesUseCase(repo);
    const result = await useCase.execute();

    expect(result.runsCreated).toBe(1);
    expect(repo.createSequenceRun).toHaveBeenCalledWith(
      expect.objectContaining({
        invoiceId: "inv-1",
        sequenceId: "seq-1",
        currentStepId: "step-1",
        status: "active",
      }),
    );
  });

  it("processes invoices in batches", async () => {
    const batch1 = Array.from({ length: 100 }, (_, i) =>
      mkInvoice({ invoiceId: `inv-${i}`, invoiceNumber: `INV-${i}` }),
    );
    const batch2 = [mkInvoice({ invoiceId: "inv-100", invoiceNumber: "INV-100" })];

    const repo = createMockRepo({
      findOverdueInvoicesWithoutRun: jest
        .fn()
        .mockResolvedValueOnce(page(batch1))
        .mockResolvedValueOnce(page(batch2)),
    });

    const useCase = new TriggerSequencesUseCase(repo);
    const result = await useCase.execute();

    expect(result.invoicesProcessed).toBe(101);
    expect(repo.findOverdueInvoicesWithoutRun).toHaveBeenCalledTimes(2);
  });

  it("keeps paging on the rows read, not the rows kept, and logs dead-address skips once", async () => {
    // A full page of 100 rows read, of which 3 were dead-address skips.
    const kept = Array.from({ length: 97 }, (_, i) => mkInvoice({ invoiceId: `inv-${i}` }));
    const repo = createMockRepo({
      findOverdueInvoicesWithoutRun: jest
        .fn()
        .mockResolvedValueOnce(page(kept, 3))
        .mockResolvedValueOnce(page([], 0)),
    });
    const useCase = new TriggerSequencesUseCase(repo);
    const logSpy = jest.spyOn(
      (useCase as unknown as { logger: { log: jest.Mock } }).logger,
      "log",
    );

    const result = await useCase.execute();

    expect(repo.findOverdueInvoicesWithoutRun).toHaveBeenNthCalledWith(2, 100, 100);
    expect(result.invoicesProcessed).toBe(97);
    expect(logSpy).toHaveBeenCalledWith(
      expect.objectContaining({ event: "dead_address_skipped", count: 3 }),
    );
  });

  it("a paused customer override falls through to the customer's active tier sequence", async () => {
    const invoice = mkInvoice({
      customerSequenceId: "direct-seq",
      customerSequenceIsActive: false,
      customerTierSequenceId: "tier-seq",
      customerTierSequenceIsActive: true,
      businessDefaultSequenceId: "default-seq",
    });
    const repo = createMockRepo({
      findOverdueInvoicesWithoutRun: jest.fn().mockResolvedValue(page([invoice])),
    });

    await new TriggerSequencesUseCase(repo).execute();

    expect(repo.findSequenceFirstStep).toHaveBeenCalledWith("tier-seq");
  });

  it("a paused override with no tier sequence falls through to the business default", async () => {
    const invoice = mkInvoice({
      customerSequenceId: "direct-seq",
      customerSequenceIsActive: false,
      businessDefaultSequenceId: "default-seq",
    });
    const repo = createMockRepo({
      findOverdueInvoicesWithoutRun: jest.fn().mockResolvedValue(page([invoice])),
    });

    await new TriggerSequencesUseCase(repo).execute();

    expect(repo.findSequenceFirstStep).toHaveBeenCalledWith("default-seq");
  });

  it("uses the customer's active tier sequence over the business default", async () => {
    const invoice = mkInvoice({
      customerTierSequenceId: "tier-seq",
      customerTierSequenceIsActive: true,
      businessDefaultSequenceId: "default-seq",
    });
    const repo = createMockRepo({
      findOverdueInvoicesWithoutRun: jest.fn().mockResolvedValue(page([invoice])),
    });

    await new TriggerSequencesUseCase(repo).execute();

    expect(repo.findSequenceFirstStep).toHaveBeenCalledWith("tier-seq");
  });

  it("skips (does NOT fall through to the business default) when the customer's tier sequence is paused", async () => {
    const invoice = mkInvoice({
      customerTierSequenceId: "tier-seq",
      customerTierSequenceIsActive: false,
      businessDefaultSequenceId: "default-seq",
      businessDefaultSequenceIsActive: true,
    });
    const repo = createMockRepo({
      findOverdueInvoicesWithoutRun: jest.fn().mockResolvedValue(page([invoice])),
    });

    const result = await new TriggerSequencesUseCase(repo).execute();

    expect(result.skipped).toEqual([{ invoiceId: "inv-1", reason: "no_active_sequence" }]);
    expect(repo.findSequenceFirstStep).not.toHaveBeenCalled();
    expect(repo.createSequenceRun).not.toHaveBeenCalled();
  });

  it("skips when the default follow-up is paused and the customer has no override or tier sequence", async () => {
    const invoice = mkInvoice({
      customerSequenceId: null,
      customerSequenceIsActive: null,
      businessDefaultSequenceId: "default-seq",
      businessDefaultSequenceIsActive: false,
    });
    const repo = createMockRepo({
      findOverdueInvoicesWithoutRun: jest.fn().mockResolvedValue(page([invoice])),
    });

    const result = await new TriggerSequencesUseCase(repo).execute();

    expect(result.skipped[0].reason).toBe("no_active_sequence");
    expect(repo.findSequenceFirstStep).not.toHaveBeenCalled();
    expect(repo.createSequenceRun).not.toHaveBeenCalled();
  });
});
