import { HandleEmailReceivedUseCase } from "./handle-email-received.use-case";
import type { ResendEventsCustomerRepository } from "../domain/resend-events-customer.repository";
import type { ResendEventsSequenceRunRepository } from "../domain/resend-events-sequence-run.repository";
import type { ResendEventsBusinessRepository } from "../domain/resend-events-business.repository";
import type {
  ReplyTarget,
  ResendEventsMessageRepository,
} from "../domain/resend-events-message.repository";
import type { EmailService } from "../../message-send/domain/email.service";

const TAGGED_ID = "3f2b8c1e-9d4a-4e6f-8b2a-1c3d5e7f9a0b";

function replyTarget(overrides: Partial<ReplyTarget> = {}): ReplyTarget {
  return {
    messageId: TAGGED_ID,
    businessId: "biz-A",
    customerId: "cust-A",
    companyName: "Midwest Plastics",
    recipientEmail: "john@midwest.example.com",
    replyBody: null,
    ...overrides,
  };
}

function makeDeps(overrides: {
  runs?: Array<{ runId: string; businessId: string; companyName: string }>;
  customerRuns?: Array<{ runId: string; businessId: string; companyName: string }>;
  sentMessage?: { id: string; businessId: string; replyBody: string | null } | null;
  replyTarget?: ReplyTarget | null;
  ownerEmail?: string | null;
  sendRejects?: Error;
} = {}) {
  const customerRepo: jest.Mocked<ResendEventsCustomerRepository> = {
    findActiveRunsByContactEmail: jest.fn().mockResolvedValue(overrides.runs ?? []),
    findActiveRunsForCustomer: jest.fn().mockResolvedValue(overrides.customerRuns ?? []),
  };
  const runRepo: jest.Mocked<ResendEventsSequenceRunRepository> = {
    stopRun: jest.fn().mockResolvedValue(undefined),
    pauseRun: jest.fn().mockResolvedValue(undefined),
  };
  const businessRepo: jest.Mocked<ResendEventsBusinessRepository> = {
    findWithOwner: jest.fn().mockResolvedValue(
      overrides.ownerEmail === null
        ? null
        : { id: "biz-1", ownerEmail: overrides.ownerEmail ?? "owner@example.com" },
    ),
  };
  const messageRepo: jest.Mocked<ResendEventsMessageRepository> = {
    findReplyTarget: jest.fn().mockResolvedValue(overrides.replyTarget ?? null),
    findByExternalId: jest.fn(),
    updateStatus: jest.fn(),
    updateOpenedAt: jest.fn(),
    updateClickedAt: jest.fn(),
    findLatestSentEmailForRun: jest
      .fn()
      .mockResolvedValue(overrides.sentMessage === undefined ? { id: "msg-1", businessId: "biz-1" } : overrides.sentMessage),
    markReplied: jest.fn().mockResolvedValue(undefined),
  };
  const emailService: jest.Mocked<EmailService> = {
    send: overrides.sendRejects
      ? jest.fn().mockRejectedValue(overrides.sendRejects)
      : jest.fn().mockResolvedValue(undefined),
  };

  const uc = new HandleEmailReceivedUseCase(
    customerRepo,
    runRepo,
    businessRepo,
    messageRepo,
    emailService,
  );

  return { uc, customerRepo, runRepo, businessRepo, messageRepo, emailService };
}

describe("HandleEmailReceivedUseCase", () => {
  describe("tagged reply (Reply-To carries the message id)", () => {
    it("stops all of that customer's runs in that business only, never another business's", async () => {
      const deps = makeDeps({
        replyTarget: replyTarget(),
        // Two overdue invoices for this customer at business A.
        customerRuns: [
          { runId: "run-A1", businessId: "biz-A", companyName: "Midwest Plastics" },
          { runId: "run-A2", businessId: "biz-A", companyName: "Midwest Plastics" },
        ],
        // Same client is also on business B's run: an untagged match would stop it too.
        runs: [{ runId: "run-B", businessId: "biz-B", companyName: "Midwest Plastics" }],
      });

      await deps.uc.execute({
        fromEmail: "john@midwest.example.com",
        replyBody: "paying friday",
        replyToMessageId: TAGGED_ID,
      });

      expect(deps.messageRepo.findReplyTarget).toHaveBeenCalledWith(TAGGED_ID);
      expect(deps.customerRepo.findActiveRunsForCustomer).toHaveBeenCalledWith("biz-A", "cust-A");
      expect(deps.customerRepo.findActiveRunsByContactEmail).not.toHaveBeenCalled();
      expect(deps.runRepo.stopRun).toHaveBeenCalledTimes(2);
      expect(deps.runRepo.stopRun).toHaveBeenCalledWith("run-A1", "biz-A", "client_replied");
      expect(deps.runRepo.stopRun).toHaveBeenCalledWith("run-A2", "biz-A", "client_replied");
      expect(deps.runRepo.stopRun).not.toHaveBeenCalledWith("run-B", "biz-B", expect.anything());
      expect(deps.messageRepo.markReplied).toHaveBeenCalledTimes(1);
      expect(deps.messageRepo.markReplied).toHaveBeenCalledWith(
        TAGGED_ID,
        "biz-A",
        "paying friday",
        expect.any(Date),
      );
      expect(deps.messageRepo.findLatestSentEmailForRun).not.toHaveBeenCalled();
      expect(deps.businessRepo.findWithOwner).toHaveBeenCalledWith("biz-A");
      expect(deps.emailService.send).toHaveBeenCalledTimes(1);
    });

    it("still acts when a colleague replies from another address (the tag is signed)", async () => {
      const deps = makeDeps({
        replyTarget: replyTarget(),
        customerRuns: [{ runId: "run-A1", businessId: "biz-A", companyName: "Midwest Plastics" }],
      });

      await deps.uc.execute({
        fromEmail: "ap-team@midwest.example.com",
        replyBody: "forwarding to AP",
        replyToMessageId: TAGGED_ID,
      });

      expect(deps.runRepo.stopRun).toHaveBeenCalledWith("run-A1", "biz-A", "client_replied");
    });

    it("records the reply and alerts the owner when the customer has no active runs (no run changes)", async () => {
      const deps = makeDeps({
        replyTarget: replyTarget(),
        customerRuns: [],
        runs: [{ runId: "run-B", businessId: "biz-B", companyName: "Other" }],
      });

      await deps.uc.execute({
        fromEmail: "john@midwest.example.com",
        replyBody: "thanks",
        replyToMessageId: TAGGED_ID,
      });

      expect(deps.messageRepo.markReplied).toHaveBeenCalledWith(TAGGED_ID, "biz-A", "thanks", expect.any(Date));
      expect(deps.runRepo.stopRun).not.toHaveBeenCalled();
      expect(deps.runRepo.pauseRun).not.toHaveBeenCalled();
      expect(deps.customerRepo.findActiveRunsByContactEmail).not.toHaveBeenCalled();
      expect(deps.emailService.send).toHaveBeenCalledTimes(1);
      const sent = deps.emailService.send.mock.calls[0][0];
      expect(sent.html).not.toContain("has been stopped");
    });

    it("is a no-op on duplicate delivery: no second record, stop or alert", async () => {
      const deps = makeDeps({
        replyTarget: replyTarget({ replyBody: "paying friday" }),
        customerRuns: [{ runId: "run-A1", businessId: "biz-A", companyName: "Midwest Plastics" }],
      });

      await deps.uc.execute({
        fromEmail: "john@midwest.example.com",
        replyBody: "paying friday",
        replyToMessageId: TAGGED_ID,
      });

      expect(deps.messageRepo.markReplied).not.toHaveBeenCalled();
      expect(deps.runRepo.stopRun).not.toHaveBeenCalled();
      expect(deps.emailService.send).not.toHaveBeenCalled();
    });

    it("falls back to sender matching when the tag names an unknown message", async () => {
      const deps = makeDeps({
        replyTarget: null,
        runs: [{ runId: "run-1", businessId: "biz-1", companyName: "Midwest Plastics" }],
      });

      await deps.uc.execute({
        fromEmail: "john@midwest.example.com",
        replyBody: "hi",
        replyToMessageId: TAGGED_ID,
      });

      expect(deps.customerRepo.findActiveRunsByContactEmail).toHaveBeenCalledWith("john@midwest.example.com");
      expect(deps.runRepo.stopRun).toHaveBeenCalledWith("run-1", "biz-1", "client_replied");
    });
  });

  describe("untagged reply (sender address match)", () => {
    it("returns early when no active runs match the sender email", async () => {
      const deps = makeDeps({ runs: [] });
      await deps.uc.execute({ fromEmail: "no-such@example.com", replyBody: "hi", replyToMessageId: null });

      expect(deps.messageRepo.findReplyTarget).not.toHaveBeenCalled();
      expect(deps.runRepo.stopRun).not.toHaveBeenCalled();
      expect(deps.messageRepo.markReplied).not.toHaveBeenCalled();
    });

    it("for each active run: persists reply body on the latest sent email, enqueues ai-draft, stops the run, and alerts the owner", async () => {
      const deps = makeDeps({
        runs: [{ runId: "run-1", businessId: "biz-1", companyName: "Midwest Plastics" }],
        sentMessage: { id: "msg-1", businessId: "biz-1", replyBody: null },
      });

      await deps.uc.execute({
        fromEmail: "john@midwest.example.com",
        replyBody: "we dispute this",
        replyToMessageId: null,
      });

      expect(deps.messageRepo.findLatestSentEmailForRun).toHaveBeenCalledWith("run-1");
      expect(deps.messageRepo.markReplied).toHaveBeenCalledWith(
        "msg-1",
        "biz-1",
        "we dispute this",
        expect.any(Date),
      );
      expect(deps.runRepo.stopRun).toHaveBeenCalledWith("run-1", "biz-1", "client_replied");
      expect(deps.emailService.send).toHaveBeenCalledTimes(1);
    });

    it("skips draft enqueue when no sent email exists on the run, but still stops the run and alerts the owner", async () => {
      const deps = makeDeps({
        runs: [{ runId: "run-1", businessId: "biz-1", companyName: "Midwest Plastics" }],
        sentMessage: null,
      });

      await deps.uc.execute({ fromEmail: "john@midwest.example.com", replyBody: "ok", replyToMessageId: null });

      expect(deps.messageRepo.markReplied).not.toHaveBeenCalled();
      expect(deps.runRepo.stopRun).toHaveBeenCalledTimes(1);
      expect(deps.emailService.send).toHaveBeenCalledTimes(1);
    });

    it("is a no-op on duplicate delivery (untagged): reply already on the message", async () => {
      const deps = makeDeps({
        runs: [{ runId: "run-1", businessId: "biz-1", companyName: "Midwest Plastics" }],
        sentMessage: { id: "msg-1", businessId: "biz-1", replyBody: "hello" },
      });

      await deps.uc.execute({ fromEmail: "john@midwest.example.com", replyBody: "hello", replyToMessageId: null });

      expect(deps.messageRepo.markReplied).not.toHaveBeenCalled();
      expect(deps.runRepo.stopRun).not.toHaveBeenCalled();
      expect(deps.emailService.send).not.toHaveBeenCalled();
    });

    it("processes all matching runs even when one has no sent email", async () => {
      const deps = makeDeps({
        runs: [
          { runId: "run-1", businessId: "biz-1", companyName: "First" },
          { runId: "run-2", businessId: "biz-2", companyName: "Second" },
        ],
      });
      deps.messageRepo.findLatestSentEmailForRun
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: "msg-2", businessId: "biz-2", replyBody: null });

      await deps.uc.execute({ fromEmail: "client@example.com", replyBody: "hi", replyToMessageId: null });

      expect(deps.runRepo.stopRun).toHaveBeenCalledTimes(2);
      expect(deps.messageRepo.markReplied).toHaveBeenCalledTimes(1);
      expect(deps.messageRepo.markReplied).toHaveBeenCalledWith("msg-2", "biz-2", "hi", expect.any(Date));
    });
  });
});
