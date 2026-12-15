import { StartFollowUpUseCase } from "./start-follow-up.use-case";
import type {
  FollowUpContext,
  StartFollowUpRepository,
} from "../domain/start-follow-up.repository";
import {
  InvoiceNotFoundError,
  InvoiceNotChaseableError,
  NoActiveSequenceError,
  NoStepsError,
} from "../domain/invoice.errors";

const INVOICE_ID = "11111111-1111-1111-1111-111111111111";
const BUSINESS_ID = "22222222-2222-2222-2222-222222222222";

function baseContext(overrides: Partial<FollowUpContext> = {}): FollowUpContext {
  return {
    status: "overdue",
    dueDate: new Date("2099-01-10T00:00:00Z"),
    businessTimezone: "America/New_York",
    customerId: "33333333-3333-3333-3333-333333333333",
    customerSequenceId: null,
    customerSequenceIsActive: null,
    customerTierSequenceId: null,
    customerTierSequenceIsActive: null,
    businessDefaultSequenceId: "seq-default",
    businessDefaultSequenceIsActive: true,
    ...overrides,
  };
}

function makeRepo(overrides: Partial<StartFollowUpRepository> = {}): StartFollowUpRepository {
  return {
    getFollowUpContext: jest.fn().mockResolvedValue(baseContext()),
    findAnyActiveSequenceId: jest.fn().mockResolvedValue("seq-any"),
    findSequenceFirstStep: jest
      .fn()
      .mockResolvedValue({ firstStepId: "step-1", firstStepDelayDays: 0 }),
    createSequenceRun: jest.fn().mockResolvedValue({ created: true, runId: "run-1" }),
    ...overrides,
  };
}

describe("StartFollowUpUseCase", () => {
  it("creates a run on the business default sequence (happy path)", async () => {
    const repo = makeRepo();
    const useCase = new StartFollowUpUseCase(repo);

    const result = await useCase.execute(INVOICE_ID, BUSINESS_ID);

    expect(result).toEqual({ runId: "run-1", created: true, status: "active" });
    expect(repo.createSequenceRun).toHaveBeenCalledWith(
      expect.objectContaining({
        invoiceId: INVOICE_ID,
        businessId: BUSINESS_ID,
        sequenceId: "seq-default",
        currentStepId: "step-1",
        status: "active",
        firstStepSubject: null,
        firstStepBody: null,
        firstStepIncludePaymentLink: null,
        firstStepSkip: null,
      }),
    );
  });

  it("prefers an active customer override sequence", async () => {
    const repo = makeRepo({
      getFollowUpContext: jest.fn().mockResolvedValue(
        baseContext({ customerSequenceId: "seq-override", customerSequenceIsActive: true }),
      ),
    });
    const useCase = new StartFollowUpUseCase(repo);

    await useCase.execute(INVOICE_ID, BUSINESS_ID);

    expect(repo.createSequenceRun).toHaveBeenCalledWith(
      expect.objectContaining({ sequenceId: "seq-override" }),
    );
  });

  it("a paused customer override falls through to the customer's active tier sequence", async () => {
    const repo = makeRepo({
      getFollowUpContext: jest.fn().mockResolvedValue(
        baseContext({
          customerSequenceId: "seq-override",
          customerSequenceIsActive: false,
          customerTierSequenceId: "seq-tier",
          customerTierSequenceIsActive: true,
        }),
      ),
    });

    await new StartFollowUpUseCase(repo).execute(INVOICE_ID, BUSINESS_ID);

    expect(repo.createSequenceRun).toHaveBeenCalledWith(expect.objectContaining({ sequenceId: "seq-tier" }));
  });

  it("a paused override with no tier sequence falls through to the business default", async () => {
    const repo = makeRepo({
      getFollowUpContext: jest.fn().mockResolvedValue(
        baseContext({ customerSequenceId: "seq-override", customerSequenceIsActive: false }),
      ),
    });

    await new StartFollowUpUseCase(repo).execute(INVOICE_ID, BUSINESS_ID);

    expect(repo.createSequenceRun).toHaveBeenCalledWith(expect.objectContaining({ sequenceId: "seq-default" }));
  });

  it("uses the customer's active tier sequence over the default", async () => {
    const repo = makeRepo({
      getFollowUpContext: jest.fn().mockResolvedValue(
        baseContext({ customerTierSequenceId: "seq-tier", customerTierSequenceIsActive: true }),
      ),
    });

    await new StartFollowUpUseCase(repo).execute(INVOICE_ID, BUSINESS_ID);

    expect(repo.createSequenceRun).toHaveBeenCalledWith(expect.objectContaining({ sequenceId: "seq-tier" }));
  });

  it("manual start: a paused tier sequence with an active default uses the default (before the oldest-active fallback)", async () => {
    const repo = makeRepo({
      getFollowUpContext: jest.fn().mockResolvedValue(
        baseContext({ customerTierSequenceId: "seq-tier", customerTierSequenceIsActive: false }),
      ),
    });

    await new StartFollowUpUseCase(repo).execute(INVOICE_ID, BUSINESS_ID);

    expect(repo.createSequenceRun).toHaveBeenCalledWith(expect.objectContaining({ sequenceId: "seq-default" }));
    expect(repo.findAnyActiveSequenceId).not.toHaveBeenCalled();
  });

  it("manual start: a paused tier sequence and a paused default use the oldest-active fallback", async () => {
    const repo = makeRepo({
      getFollowUpContext: jest.fn().mockResolvedValue(
        baseContext({
          customerTierSequenceId: "seq-tier",
          customerTierSequenceIsActive: false,
          businessDefaultSequenceIsActive: false,
        }),
      ),
    });

    await new StartFollowUpUseCase(repo).execute(INVOICE_ID, BUSINESS_ID);

    expect(repo.createSequenceRun).toHaveBeenCalledWith(expect.objectContaining({ sequenceId: "seq-any" }));
  });

  it("no tier sequence and no override resolves to the business default", async () => {
    const repo = makeRepo();

    await new StartFollowUpUseCase(repo).execute(INVOICE_ID, BUSINESS_ID);

    expect(repo.createSequenceRun).toHaveBeenCalledWith(expect.objectContaining({ sequenceId: "seq-default" }));
    expect(repo.findAnyActiveSequenceId).not.toHaveBeenCalled();
  });

  it("returns already_running when a run already exists (dedup)", async () => {
    const repo = makeRepo({
      createSequenceRun: jest.fn().mockResolvedValue({ created: false, runId: null }),
    });
    const useCase = new StartFollowUpUseCase(repo);

    const result = await useCase.execute(INVOICE_ID, BUSINESS_ID);

    expect(result).toEqual({ runId: null, created: false, status: "already_running" });
  });

  it("throws InvoiceNotFoundError when the invoice is missing", async () => {
    const repo = makeRepo({ getFollowUpContext: jest.fn().mockResolvedValue(null) });
    const useCase = new StartFollowUpUseCase(repo);

    await expect(useCase.execute(INVOICE_ID, BUSINESS_ID)).rejects.toBeInstanceOf(
      InvoiceNotFoundError,
    );
  });

  it("throws InvoiceNotChaseableError for paid/voided invoices", async () => {
    const repo = makeRepo({
      getFollowUpContext: jest.fn().mockResolvedValue(baseContext({ status: "paid" })),
    });
    const useCase = new StartFollowUpUseCase(repo);

    await expect(useCase.execute(INVOICE_ID, BUSINESS_ID)).rejects.toBeInstanceOf(
      InvoiceNotChaseableError,
    );
  });

  it("manual start falls back to the oldest active sequence when the business has no default", async () => {
    const repo = makeRepo({
      getFollowUpContext: jest.fn().mockResolvedValue(
        baseContext({ businessDefaultSequenceId: null, businessDefaultSequenceIsActive: null }),
      ),
    });

    await new StartFollowUpUseCase(repo).execute(INVOICE_ID, BUSINESS_ID);

    expect(repo.findAnyActiveSequenceId).toHaveBeenCalledWith(BUSINESS_ID);
    expect(repo.createSequenceRun).toHaveBeenCalledWith(expect.objectContaining({ sequenceId: "seq-any" }));
  });

  it("manual start falls back to an active sequence when the default is paused", async () => {
    const repo = makeRepo({
      getFollowUpContext: jest.fn().mockResolvedValue(baseContext({ businessDefaultSequenceIsActive: false })),
    });

    await new StartFollowUpUseCase(repo).execute(INVOICE_ID, BUSINESS_ID);

    expect(repo.createSequenceRun).toHaveBeenCalledWith(expect.objectContaining({ sequenceId: "seq-any" }));
  });

  it("throws NoActiveSequenceError (422) only when nothing resolves and the business has no active sequence", async () => {
    const repo = makeRepo({
      getFollowUpContext: jest.fn().mockResolvedValue(
        baseContext({ businessDefaultSequenceId: null, businessDefaultSequenceIsActive: null }),
      ),
      findAnyActiveSequenceId: jest.fn().mockResolvedValue(null),
    });

    await expect(new StartFollowUpUseCase(repo).execute(INVOICE_ID, BUSINESS_ID)).rejects.toBeInstanceOf(
      NoActiveSequenceError,
    );
    expect(repo.createSequenceRun).not.toHaveBeenCalled();
  });

  it("throws NoStepsError when the resolved sequence has no steps", async () => {
    const repo = makeRepo({ findSequenceFirstStep: jest.fn().mockResolvedValue(null) });
    const useCase = new StartFollowUpUseCase(repo);

    await expect(useCase.execute(INVOICE_ID, BUSINESS_ID)).rejects.toBeInstanceOf(NoStepsError);
  });

  describe("opts mapping", () => {
    it("maps subject, body, includePaymentLink to run create data", async () => {
      const repo = makeRepo();
      const useCase = new StartFollowUpUseCase(repo);

      await useCase.execute(INVOICE_ID, BUSINESS_ID, {
        subject: "Custom subject",
        body: "Custom body text",
        includePaymentLink: false,
      });

      expect(repo.createSequenceRun).toHaveBeenCalledWith(
        expect.objectContaining({
          firstStepSubject: "Custom subject",
          firstStepBody: "Custom body text",
          firstStepIncludePaymentLink: false,
          firstStepSkip: null,
        }),
      );
    });

    it("sets firstStepSkip=true when sendByEmail is false", async () => {
      const repo = makeRepo();
      const useCase = new StartFollowUpUseCase(repo);

      await useCase.execute(INVOICE_ID, BUSINESS_ID, { sendByEmail: false });

      expect(repo.createSequenceRun).toHaveBeenCalledWith(
        expect.objectContaining({
          firstStepSkip: true,
          firstStepSubject: null,
          firstStepBody: null,
          firstStepIncludePaymentLink: null,
        }),
      );
    });

    it("sets firstStepSkip=null when sendByEmail is true", async () => {
      const repo = makeRepo();
      const useCase = new StartFollowUpUseCase(repo);

      await useCase.execute(INVOICE_ID, BUSINESS_ID, { sendByEmail: true });

      expect(repo.createSequenceRun).toHaveBeenCalledWith(
        expect.objectContaining({ firstStepSkip: null }),
      );
    });

    it("sets all fields to null when no opts provided (default behavior unchanged)", async () => {
      const repo = makeRepo();
      const useCase = new StartFollowUpUseCase(repo);

      await useCase.execute(INVOICE_ID, BUSINESS_ID);

      expect(repo.createSequenceRun).toHaveBeenCalledWith(
        expect.objectContaining({
          firstStepSubject: null,
          firstStepBody: null,
          firstStepIncludePaymentLink: null,
          firstStepSkip: null,
        }),
      );
    });
  });
});
