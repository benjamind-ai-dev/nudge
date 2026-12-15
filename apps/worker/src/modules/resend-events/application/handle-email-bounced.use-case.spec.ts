import { HandleEmailBouncedUseCase } from "./handle-email-bounced.use-case";
import {
  mockContext,
  mockMessage,
  makeAlertContextRepo,
  makeBusinessRepo,
  makeConfig,
  makeEmailService,
  makeMessageRepo,
  makeProblemRepo,
} from "./owner-alert-test-helpers";

function build(opts: {
  context?: ReturnType<typeof makeAlertContextRepo>;
  problemRepo?: ReturnType<typeof makeProblemRepo>;
  message?: ReturnType<typeof makeMessageRepo>;
  business?: ReturnType<typeof makeBusinessRepo>;
} = {}) {
  const messageRepo = opts.message ?? makeMessageRepo();
  const problemRepo = opts.problemRepo ?? makeProblemRepo();
  const emailService = makeEmailService();
  const useCase = new HandleEmailBouncedUseCase(
    messageRepo,
    problemRepo,
    opts.business ?? makeBusinessRepo(),
    emailService,
    opts.context ?? makeAlertContextRepo(),
    makeConfig(),
  );
  return { useCase, messageRepo, problemRepo, emailService };
}

const ownerAlertMessage = () => makeMessageRepo({ ...mockMessage, isOwnerAlert: true });

describe("HandleEmailBouncedUseCase", () => {
  it("records the bounce for the whole customer in one call", async () => {
    const { useCase, problemRepo } = build();
    await useCase.execute({ externalMessageId: "re_abc" });

    expect(problemRepo.record).toHaveBeenCalledWith({
      messageId: "msg-uuid",
      businessId: "biz-uuid",
      problem: "bounced",
      customer: { customerId: "cust-uuid", contactEmail: "ap@globex.test" },
      runId: "run-uuid",
      runAction: "stop",
      reason: "email_bounced",
    });
  });

  it("names the customer, invoice, exact amount and bounced address, and links to the app", async () => {
    const { useCase, emailService } = build();
    await useCase.execute({ externalMessageId: "re_abc" });

    const sent = emailService.send.mock.calls[0][0];
    expect(sent.to).toBe("sandra@example.com");
    expect(sent.subject).toContain("Globex Ltd");
    expect(sent.subject).not.toContain("Acme Corp");
    expect(sent.html).toContain("INV-1042");
    expect(sent.html).toContain("$1,234.56");
    expect(sent.html).toContain("ap@globex.test");
    expect(sent.html).toContain("Follow-ups for this customer are stopped.");
    expect(sent.html).toContain("This includes any follow-ups you had paused.");
    expect(sent.html).toContain("QuickBooks or Xero");
    expect(sent.html).toContain("restart follow-ups from Nudge");
    expect(sent.html).not.toMatch(/resume automated follow-ups/i);
    expect(sent.html).toContain('href="https://app.example.test/invoices"');
  });

  it("uses the invoice copy when only this run was stopped (address changed)", async () => {
    const { useCase, emailService } = build({
      problemRepo: makeProblemRepo({ transitioned: true, customerWide: false, runsAffected: 1 }),
    });
    await useCase.execute({ externalMessageId: "re_abc" });

    const html = emailService.send.mock.calls[0][0].html;
    expect(html).toContain("Follow-ups for this invoice are stopped.");
    expect(html).not.toContain("This includes any follow-ups you had paused.");
  });

  it("falls back to this run only, and still alerts, when the recipient address is unknown", async () => {
    const { useCase, problemRepo, emailService } = build({
      context: makeAlertContextRepo({ ...mockContext, recipientEmail: null }),
      problemRepo: makeProblemRepo({ transitioned: true, customerWide: false, runsAffected: 1 }),
    });
    await useCase.execute({ externalMessageId: "re_abc" });

    expect(problemRepo.record).toHaveBeenCalledWith(
      expect.objectContaining({ customer: null, runId: "run-uuid" }),
    );
    expect(emailService.send).toHaveBeenCalledTimes(1);
  });

  it("escapes customer-controlled values in the alert HTML", async () => {
    const { useCase, emailService } = build({
      context: makeAlertContextRepo({
        ...mockContext,
        customerName: '<script>alert("x")</script> & Co',
        invoiceNumber: "<b>1</b>",
        recipientEmail: '"><img src=x>@evil.test',
      }),
    });
    await useCase.execute({ externalMessageId: "re_abc" });

    const html = emailService.send.mock.calls[0][0].html;
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<b>1</b>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("&amp; Co");
  });

  it("omits the amount row when nothing is owed", async () => {
    const { useCase, emailService } = build({
      context: makeAlertContextRepo({ ...mockContext, amountDueCents: 0 }),
    });
    await useCase.execute({ externalMessageId: "re_abc" });
    expect(emailService.send.mock.calls[0][0].html).not.toContain("Amount due");
  });

  it("never claims a stop that did not happen: says follow-ups were already stopped or paused", async () => {
    const { useCase, emailService } = build({
      problemRepo: makeProblemRepo({ transitioned: true, customerWide: false, runsAffected: 0 }),
    });
    await useCase.execute({ externalMessageId: "re_abc" });

    const html = emailService.send.mock.calls[0][0].html;
    expect(html).toContain("Follow-ups were already stopped or paused for this invoice.");
    expect(html).not.toContain("are stopped");
  });

  it("skips silently when message is not found", async () => {
    const { useCase, problemRepo, emailService } = build({ message: makeMessageRepo(null) });
    await expect(useCase.execute({ externalMessageId: "re_unknown" })).resolves.not.toThrow();
    expect(problemRepo.record).not.toHaveBeenCalled();
    expect(emailService.send).not.toHaveBeenCalled();
  });

  it("does nothing more on a retried batch (already bounced/complained/failed)", async () => {
    const { useCase, emailService } = build({
      problemRepo: makeProblemRepo({ transitioned: false, customerWide: false, runsAffected: 0 }),
    });
    await useCase.execute({ externalMessageId: "re_abc" });
    expect(emailService.send).not.toHaveBeenCalled();
  });

  it("marks an owner-alert message but touches no runs and sends no alert", async () => {
    const { useCase, problemRepo, emailService } = build({ message: ownerAlertMessage() });
    await useCase.execute({ externalMessageId: "re_abc" });

    expect(problemRepo.record).toHaveBeenCalledWith(
      expect.objectContaining({ customer: null, runId: null }),
    );
    expect(emailService.send).not.toHaveBeenCalled();
  });

  it("does not send an alert when the business has no entitled owner", async () => {
    const { useCase, emailService } = build({ business: makeBusinessRepo(null) });
    await useCase.execute({ externalMessageId: "re_abc" });
    expect(emailService.send).not.toHaveBeenCalled();
  });

  it("continues when the alert email fails to send", async () => {
    const { useCase, emailService } = build();
    emailService.send.mockRejectedValue(new Error("resend down"));
    await expect(useCase.execute({ externalMessageId: "re_abc" })).resolves.not.toThrow();
  });
});
