import { HandleEmailReceivedUseCase, ReplyAlertClaimBusyError } from "./handle-email-received.use-case";
import type {
  LatestSenderMessage,
  ResendEventsCustomerRepository,
} from "../domain/resend-events-customer.repository";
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
  runs?: Array<{ runId: string; businessId: string; companyName: string; startedAt?: Date }>;
  customerRuns?: Array<{ runId: string; businessId: string; companyName: string }>;
  sentMessage?: { id: string; businessId: string } | null;
  replyTarget?: ReplyTarget | null;
  ownerEmail?: string | null;
  sendRejects?: Error;
  existing?: InboundReplyRecord[];
  commitOutcome?: "committed" | "duplicate";
  /** Rows the repository returns once the commit happened (what the transaction really did). */
  committedRows?: InboundReplyRecord[];
  /** Most recent sender among the businesses with active runs (the call that passes business ids). */
  latestAmongActive?: LatestSenderMessage | null;
  /** Most recent sender overall (the call without business ids). */
  latestOverall?: LatestSenderMessage | null;
} = {}) {
  const firstRun = overrides.runs?.[0];
  const defaultSender = firstRun
    ? { messageId: "msg-sender", businessId: firstRun.businessId, companyName: firstRun.companyName }
    : null;
  const customerRepo: jest.Mocked<ResendEventsCustomerRepository> = {
    findLatestSenderForRecipient: jest
      .fn()
      .mockImplementation(async (_email: string, ids?: string[]) =>
        ids
          ? overrides.latestAmongActive === undefined
            ? defaultSender
            : overrides.latestAmongActive
          : overrides.latestOverall === undefined
            ? defaultSender
            : overrides.latestOverall,
      ),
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
    // First call: already claimed? Later calls (after commit): the rows it wrote.
    findByEmailId: jest
      .fn()
      .mockResolvedValueOnce(overrides.existing ?? [])
      .mockImplementation(
        async () =>
          overrides.committedRows ??
          (inboundRepo.commit.mock.calls.at(-1)?.[0].entries ?? []).map((e) => ({
            businessId: e.businessId,
            companyName: e.companyName,
            sequenceStopped: e.runIds.length > 0,
            alertSentAt: null,
          })),
      ),
    commit: jest.fn().mockResolvedValue(overrides.commitOutcome ?? "committed"),
    claimAlert: jest.fn().mockResolvedValue(true),
    releaseAlert: jest.fn().mockResolvedValue(undefined),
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
          entries: [expect.objectContaining({ messageIds: [TAGGED_ID], runIds: [] })],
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

    it("uses only the business that most recently emailed the sender; never writes into the others", async () => {
      const deps = makeDeps({
        runs: [
          { runId: "run-1", businessId: "biz-1", companyName: "First" },
          { runId: "run-2", businessId: "biz-1", companyName: "First" },
          { runId: "run-3", businessId: "biz-2", companyName: "Second" },
        ],
        latestAmongActive: { messageId: "msg-s2", businessId: "biz-2", companyName: "Second" },
      });

      await deps.uc.execute(input({ fromEmail: "Shared@Client.example.com" }));

      expect(deps.customerRepo.findLatestSenderForRecipient).toHaveBeenCalledWith("Shared@Client.example.com", [
        "biz-1",
        "biz-2",
      ]);
      expect(deps.inboundRepo.commit).toHaveBeenCalledTimes(1);
      const { entries } = deps.inboundRepo.commit.mock.calls[0][0];
      expect(entries).toEqual([
        { businessId: "biz-2", companyName: "Second", messageIds: ["msg-1"], runIds: ["run-3"] },
      ]);
      expect(deps.messageRepo.findLatestSentEmailForRun).not.toHaveBeenCalledWith("run-1");
      expect(deps.emailService.send).toHaveBeenCalledTimes(1);
    });

    it("with no active runs anywhere, records the reply on the latest sender's message and alerts that owner (not stopped)", async () => {
      const deps = makeDeps({
        runs: [],
        latestOverall: { messageId: "msg-old", businessId: "biz-9", companyName: "Old Client" },
      });

      await deps.uc.execute(input());

      expect(deps.customerRepo.findLatestSenderForRecipient).toHaveBeenCalledWith("john@midwest.example.com");
      expect(deps.inboundRepo.commit).toHaveBeenCalledWith(
        expect.objectContaining({
          entries: [{ businessId: "biz-9", companyName: "Old Client", messageIds: [], runIds: [] }],
        }),
      );
      expect(deps.emailService.send).toHaveBeenCalledTimes(1);
      expect(deps.emailService.send.mock.calls[0][0].html).not.toContain("has been stopped");
    });

    it("never falls back to another business: active-run businesses that did not email the sender, latest-started run wins", async () => {
      const deps = makeDeps({
        runs: [
          { runId: "run-1", businessId: "biz-1", companyName: "First", startedAt: new Date("2026-01-01") },
          { runId: "run-2", businessId: "biz-2", companyName: "Second", startedAt: new Date("2026-03-01") },
        ],
        latestAmongActive: null,
        // Some other business did email this address, but it has no active runs: must be ignored.
        latestOverall: { messageId: "msg-other", businessId: "biz-9", companyName: "Other" },
      });

      await deps.uc.execute(input());

      expect(deps.inboundRepo.commit).toHaveBeenCalledWith(
        expect.objectContaining({
          entries: [{ businessId: "biz-2", companyName: "Second", messageIds: ["msg-1"], runIds: ["run-2"] }],
        }),
      );
      expect(deps.customerRepo.findLatestSenderForRecipient).toHaveBeenCalledTimes(1);
    });

    it("logs and does nothing when no business ever emailed the sender", async () => {
      const deps = makeDeps({
        runs: [],
        latestOverall: null,
      });

      await deps.uc.execute(input());

      expect(deps.inboundRepo.commit).not.toHaveBeenCalled();
      expect(deps.emailService.send).not.toHaveBeenCalled();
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
      // The failed attempt hands its claim back so the retry can send.
      expect(first.inboundRepo.releaseAlert).toHaveBeenCalledWith(EMAIL_ID, "biz-A");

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

    it("words the alert from what the transaction really stopped, not from the plan", async () => {
      const deps = makeDeps({
        replyTarget: replyTarget(),
        customerRuns: [{ runId: "run-A1", businessId: "biz-A", companyName: "Midwest Plastics" }],
        // Another delivery stopped the run first: the commit stopped nothing.
        committedRows: [{ businessId: "biz-A", companyName: "Midwest Plastics", sequenceStopped: false, alertSentAt: null }],
      });

      await deps.uc.execute(input({ replyToMessageId: TAGGED_ID }));

      expect(deps.emailService.send.mock.calls[0][0].html).not.toContain("has been stopped");
    });

    it("does not send when another delivery holds the alert claim, and retries later", async () => {
      const deps = makeDeps({ replyTarget: replyTarget() });
      deps.inboundRepo.claimAlert.mockResolvedValue(false);

      await expect(deps.uc.execute(input({ replyToMessageId: TAGGED_ID }))).rejects.toThrow(ReplyAlertClaimBusyError);

      expect(deps.emailService.send).not.toHaveBeenCalled();
      expect(deps.inboundRepo.markAlertSent).not.toHaveBeenCalled();
    });

    it("claims the alert before sending", async () => {
      const deps = makeDeps({ replyTarget: replyTarget() });
      const order: string[] = [];
      deps.inboundRepo.claimAlert.mockImplementation(async () => (order.push("claim"), true));
      deps.emailService.send.mockImplementation(async () => {
        order.push("send");
        return { externalMessageId: "re_out" };
      });

      await deps.uc.execute(input({ replyToMessageId: TAGGED_ID }));

      expect(order).toEqual(["claim", "send"]);
    });

    it("carries on when marking the alert as sent fails", async () => {
      const deps = makeDeps({
        runs: [{ runId: "run-1", businessId: "biz-1", companyName: "First" }],
      });
      deps.inboundRepo.markAlertSent.mockRejectedValue(new Error("db blip"));

      await expect(deps.uc.execute(input())).resolves.toBeUndefined();
      expect(deps.emailService.send).toHaveBeenCalledTimes(1);
    });

    it("treats a business with no owner as nothing to send and marks it done", async () => {
      const deps = makeDeps({ replyTarget: replyTarget(), ownerEmail: null });

      await deps.uc.execute(input({ replyToMessageId: TAGGED_ID }));

      expect(deps.emailService.send).not.toHaveBeenCalled();
      expect(deps.inboundRepo.markAlertSent).toHaveBeenCalledWith(EMAIL_ID, "biz-A");
    });
  });
});
