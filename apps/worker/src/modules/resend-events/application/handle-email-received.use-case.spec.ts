import { HandleEmailReceivedUseCase } from "./handle-email-received.use-case";
import type { ResendEventsCustomerRepository } from "../domain/resend-events-customer.repository";
import type { ResendEventsBusinessRepository } from "../domain/resend-events-business.repository";
import type {
  ReplyTarget,
  ResendEventsMessageRepository,
} from "../domain/resend-events-message.repository";
import type {
  InboundReplyRecord,
  InboundReplyRepository,
} from "../domain/inbound-reply.repository";
import type { EmailService } from "../../message-send/domain/email.service";

const TAGGED_ID = "3f2b8c1e-9d4a-4e6f-8b2a-1c3d5e7f9a0b";
const EMAIL_ID = "re_in_1";

function replyTarget(overrides: Partial<ReplyTarget> = {}): ReplyTarget {
  return {
    messageId: TAGGED_ID,
    businessId: "biz-A",
    customerId: "cust-A",
    companyName: "Midwest Plastics",
    recipientEmail: "john@midwest.example.com",
    ...overrides,
  };
}

function input(overrides: Record<string, unknown> = {}) {
  return {
    emailId: EMAIL_ID,
    fromEmail: "john@midwest.example.com",
    replyBody: "paying friday",
    replyToMessageId: null as string | null,
    ...overrides,
  };
}

function makeDeps(overrides: {
  runs?: Array<{ runId: string; businessId: string; companyName: string }>;
  customerRuns?: Array<{ runId: string; businessId: string; companyName: string }>;
  sentMessage?: { id: string; businessId: string } | null;
  replyTarget?: ReplyTarget | null;
  ownerEmail?: string | null;
  sendRejects?: Error;
  existing?: InboundReplyRecord[];
  commitOutcome?: "committed" | "duplicate";
} = {}) {
  const customerRepo: jest.Mocked<ResendEventsCustomerRepository> = {
    findActiveRunsByContactEmail: jest.fn().mockResolvedValue(overrides.runs ?? []),
    findActiveRunsForCustomer: jest.fn().mockResolvedValue(overrides.customerRuns ?? []),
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
    markReplied: jest.fn(),
  };
  const inboundRepo: jest.Mocked<InboundReplyRepository> = {
    findByEmailId: jest.fn().mockResolvedValue(overrides.existing ?? []),
    commit: jest.fn().mockResolvedValue(overrides.commitOutcome ?? "committed"),
    markAlertSent: jest.fn().mockResolvedValue(undefined),
  };
  const emailService: jest.Mocked<EmailService> = {
    send: overrides.sendRejects
      ? jest.fn().mockRejectedValue(overrides.sendRejects)
      : jest.fn().mockResolvedValue(undefined),
  };

  const uc = new HandleEmailReceivedUseCase(customerRepo, businessRepo, messageRepo, inboundRepo, emailService);
  return { uc, customerRepo, businessRepo, messageRepo, inboundRepo, emailService };
}

describe("HandleEmailReceivedUseCase", () => {
  describe("tagged reply (Reply-To carries the message id)", () => {
    it("commits one entry for that customer's runs in that business only, never another business's", async () => {
      const deps = makeDeps({
        replyTarget: replyTarget(),
        customerRuns: [
          { runId: "run-A1", businessId: "biz-A", companyName: "Midwest Plastics" },
          { runId: "run-A2", businessId: "biz-A", companyName: "Midwest Plastics" },
        ],
        // Same client is on business B's run: an untagged match would stop it too.
        runs: [{ runId: "run-B", businessId: "biz-B", companyName: "Midwest Plastics" }],
      });

      await deps.uc.execute(input({ replyToMessageId: TAGGED_ID }));

      expect(deps.messageRepo.findReplyTarget).toHaveBeenCalledWith(TAGGED_ID);
      expect(deps.customerRepo.findActiveRunsForCustomer).toHaveBeenCalledWith("biz-A", "cust-A");
      expect(deps.customerRepo.findActiveRunsByContactEmail).not.toHaveBeenCalled();
      expect(deps.inboundRepo.commit).toHaveBeenCalledTimes(1);
      expect(deps.inboundRepo.commit).toHaveBeenCalledWith({
        emailId: EMAIL_ID,
        replyBody: "paying friday",
        repliedAt: expect.any(Date),
        stoppedReason: "client_replied",
        entries: [
          {
            businessId: "biz-A",
            companyName: "Midwest Plastics",
            messageIds: [TAGGED_ID],
            runIds: ["run-A1", "run-A2"],
            sequenceStopped: true,
          },
        ],
      });
      expect(deps.emailService.send).toHaveBeenCalledTimes(1);
      expect(deps.inboundRepo.markAlertSent).toHaveBeenCalledWith(EMAIL_ID, "biz-A");
    });

    it("still acts when a colleague replies from another address (the tag is signed)", async () => {
      const deps = makeDeps({
        replyTarget: replyTarget(),
        customerRuns: [{ runId: "run-A1", businessId: "biz-A", companyName: "Midwest Plastics" }],
      });

      await deps.uc.execute(input({ fromEmail: "ap-team@midwest.example.com", replyToMessageId: TAGGED_ID }));

      expect(deps.inboundRepo.commit).toHaveBeenCalledWith(
        expect.objectContaining({ entries: [expect.objectContaining({ runIds: ["run-A1"] })] }),
      );
    });

    it("records the reply and alerts the owner when the customer has no active runs", async () => {
      const deps = makeDeps({
        replyTarget: replyTarget(),
        customerRuns: [],
        runs: [{ runId: "run-B", businessId: "biz-B", companyName: "Other" }],
      });

      await deps.uc.execute(input({ replyBody: "thanks", replyToMessageId: TAGGED_ID }));

      expect(deps.inboundRepo.commit).toHaveBeenCalledWith(
        expect.objectContaining({
          entries: [expect.objectContaining({ messageIds: [TAGGED_ID], runIds: [], sequenceStopped: false })],
        }),
      );
      expect(deps.customerRepo.findActiveRunsByContactEmail).not.toHaveBeenCalled();
      expect(deps.emailService.send).toHaveBeenCalledTimes(1);
      expect(deps.emailService.send.mock.calls[0][0].html).not.toContain("has been stopped");
    });

    it("falls back to sender matching when the tag names an unknown message", async () => {
      const deps = makeDeps({
        replyTarget: null,
        runs: [{ runId: "run-1", businessId: "biz-1", companyName: "Midwest Plastics" }],
      });

      await deps.uc.execute(input({ replyToMessageId: TAGGED_ID }));

      expect(deps.customerRepo.findActiveRunsByContactEmail).toHaveBeenCalledWith("john@midwest.example.com");
      expect(deps.inboundRepo.commit).toHaveBeenCalledWith(
        expect.objectContaining({ entries: [expect.objectContaining({ runIds: ["run-1"] })] }),
      );
    });
  });

  describe("untagged reply (sender address match)", () => {
    it("returns early without claiming anything when no active runs match", async () => {
      const deps = makeDeps({ runs: [] });

      await deps.uc.execute(input({ fromEmail: "no-such@example.com" }));

      expect(deps.messageRepo.findReplyTarget).not.toHaveBeenCalled();
      expect(deps.inboundRepo.commit).not.toHaveBeenCalled();
      expect(deps.emailService.send).not.toHaveBeenCalled();
    });

    it("attaches the reply to the run's latest sent email, stops the run and alerts the owner", async () => {
      const deps = makeDeps({
        runs: [{ runId: "run-1", businessId: "biz-1", companyName: "Midwest Plastics" }],
        sentMessage: { id: "msg-1", businessId: "biz-1" },
      });

      await deps.uc.execute(input({ replyBody: "we dispute this" }));

      expect(deps.messageRepo.findLatestSentEmailForRun).toHaveBeenCalledWith("run-1");
      expect(deps.inboundRepo.commit).toHaveBeenCalledWith(
        expect.objectContaining({
          replyBody: "we dispute this",
          entries: [
            {
              businessId: "biz-1",
              companyName: "Midwest Plastics",
              messageIds: ["msg-1"],
              runIds: ["run-1"],
              sequenceStopped: true,
            },
          ],
        }),
      );
      expect(deps.emailService.send).toHaveBeenCalledTimes(1);
    });

    it("still stops the run and alerts the owner when the run has no sent email", async () => {
      const deps = makeDeps({
        runs: [{ runId: "run-1", businessId: "biz-1", companyName: "Midwest Plastics" }],
        sentMessage: null,
      });

      await deps.uc.execute(input({ replyBody: "ok" }));

      expect(deps.inboundRepo.commit).toHaveBeenCalledWith(
        expect.objectContaining({ entries: [expect.objectContaining({ messageIds: [], runIds: ["run-1"] })] }),
      );
      expect(deps.emailService.send).toHaveBeenCalledTimes(1);
    });

    it("groups runs by business: one entry and one alert per business", async () => {
      const deps = makeDeps({
        runs: [
          { runId: "run-1", businessId: "biz-1", companyName: "First" },
          { runId: "run-2", businessId: "biz-1", companyName: "First" },
          { runId: "run-3", businessId: "biz-2", companyName: "Second" },
        ],
      });

      await deps.uc.execute(input());

      const { entries } = deps.inboundRepo.commit.mock.calls[0][0];
      expect(entries.map((e) => [e.businessId, e.runIds])).toEqual([
        ["biz-1", ["run-1", "run-2"]],
        ["biz-2", ["run-3"]],
      ]);
      expect(deps.emailService.send).toHaveBeenCalledTimes(2);
    });
  });

  describe("deduplication by inbound email id", () => {
    it("processes a second identical reply that arrives as a different email", async () => {
      const deps = makeDeps({
        replyTarget: replyTarget(),
        customerRuns: [{ runId: "run-A1", businessId: "biz-A", companyName: "Midwest Plastics" }],
        existing: [],
      });

      await deps.uc.execute(input({ emailId: "re_second", replyBody: "Thanks", replyToMessageId: TAGGED_ID }));

      expect(deps.inboundRepo.findByEmailId).toHaveBeenCalledWith("re_second");
      expect(deps.inboundRepo.commit).toHaveBeenCalledTimes(1);
      expect(deps.emailService.send).toHaveBeenCalledTimes(1);
    });

    it("does nothing for an email id that was already processed and alerted", async () => {
      const deps = makeDeps({
        replyTarget: replyTarget(),
        existing: [{ businessId: "biz-A", companyName: "Midwest Plastics", sequenceStopped: true, alertSentAt: new Date() }],
      });

      await deps.uc.execute(input({ replyToMessageId: TAGGED_ID }));

      expect(deps.inboundRepo.commit).not.toHaveBeenCalled();
      expect(deps.messageRepo.findReplyTarget).not.toHaveBeenCalled();
      expect(deps.emailService.send).not.toHaveBeenCalled();
    });

    it("skips quietly, without alerting, when a concurrent delivery wins the claim", async () => {
      const deps = makeDeps({
        replyTarget: replyTarget(),
        commitOutcome: "duplicate",
      });

      await deps.uc.execute(input({ replyToMessageId: TAGGED_ID }));

      expect(deps.emailService.send).not.toHaveBeenCalled();
      expect(deps.inboundRepo.markAlertSent).not.toHaveBeenCalled();
    });

    it("crash after commit: the retry sends the missing alert exactly once and does not re-stop runs", async () => {
      // Attempt 1: commit succeeded, then the alert send failed.
      const first = makeDeps({
        replyTarget: replyTarget(),
        customerRuns: [{ runId: "run-A1", businessId: "biz-A", companyName: "Midwest Plastics" }],
        sendRejects: new Error("resend down"),
      });
      await expect(first.uc.execute(input({ replyToMessageId: TAGGED_ID }))).rejects.toThrow("Failed to send reply alert");
      expect(first.inboundRepo.commit).toHaveBeenCalledTimes(1);
      expect(first.inboundRepo.markAlertSent).not.toHaveBeenCalled();

      // Attempt 2 (BullMQ retry): the claim exists, the alert is not marked.
      const retry = makeDeps({
        existing: [{ businessId: "biz-A", companyName: "Midwest Plastics", sequenceStopped: true, alertSentAt: null }],
      });
      await retry.uc.execute(input({ replyToMessageId: TAGGED_ID }));

      expect(retry.inboundRepo.commit).not.toHaveBeenCalled();
      expect(retry.emailService.send).toHaveBeenCalledTimes(1);
      expect(retry.inboundRepo.markAlertSent).toHaveBeenCalledWith(EMAIL_ID, "biz-A");
    });

    it("does not mark the claim when the commit itself throws, so a retry starts clean", async () => {
      const deps = makeDeps({
        replyTarget: replyTarget(),
        customerRuns: [{ runId: "run-A1", businessId: "biz-A", companyName: "Midwest Plastics" }],
      });
      deps.inboundRepo.commit.mockRejectedValue(new Error("db down"));

      await expect(deps.uc.execute(input({ replyToMessageId: TAGGED_ID }))).rejects.toThrow("db down");
      expect(deps.emailService.send).not.toHaveBeenCalled();
    });
  });

  describe("owner alert", () => {
    it("HTML-escapes the sender address and company name", async () => {
      const deps = makeDeps({
        replyTarget: replyTarget({ companyName: `<img src=x onerror="alert(1)"> & Co` }),
        customerRuns: [],
      });

      await deps.uc.execute(input({ fromEmail: `"><script>x()</script>@evil.com`, replyToMessageId: TAGGED_ID }));

      const html = deps.emailService.send.mock.calls[0][0].html;
      expect(html).not.toContain("<script>");
      expect(html).not.toContain("<img");
      expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt; &amp; Co");
      expect(html).toContain("&lt;script&gt;x()&lt;/script&gt;@evil.com");
    });

    it("treats a business with no owner as nothing to send and marks it done", async () => {
      const deps = makeDeps({ replyTarget: replyTarget(), ownerEmail: null });

      await deps.uc.execute(input({ replyToMessageId: TAGGED_ID }));

      expect(deps.emailService.send).not.toHaveBeenCalled();
      expect(deps.inboundRepo.markAlertSent).toHaveBeenCalledWith(EMAIL_ID, "biz-A");
    });
  });
});
