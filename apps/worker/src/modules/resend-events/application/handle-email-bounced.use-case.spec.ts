import { HandleEmailBouncedUseCase } from "./handle-email-bounced.use-case";
import {
  mockContext,
  makeAlertContextRepo,
  makeBusinessRepo,
  makeConfig,
  makeEmailService,
  makeMessageRepo,
  makeRunRepo,
} from "./owner-alert-test-helpers";

function build(overrides: { context?: ReturnType<typeof makeAlertContextRepo> } = {}) {
  const messageRepo = makeMessageRepo();
  const runRepo = makeRunRepo();
  const businessRepo = makeBusinessRepo();
  const emailService = makeEmailService();
  const alertContextRepo = overrides.context ?? makeAlertContextRepo();
  const useCase = new HandleEmailBouncedUseCase(
    messageRepo,
    runRepo,
    businessRepo,
    emailService,
    alertContextRepo,
    makeConfig(),
  );
  return { useCase, messageRepo, runRepo, businessRepo, emailService, alertContextRepo };
}

describe("HandleEmailBouncedUseCase", () => {
  it("marks the message bounced and stops all of the customer's runs", async () => {
    const { useCase, messageRepo, runRepo } = build();
    await useCase.execute({ externalMessageId: "re_abc" });

    expect(messageRepo.updateStatus).toHaveBeenCalledWith("msg-uuid", "biz-uuid", "bounced");
    expect(runRepo.stopActiveRunsForCustomer).toHaveBeenCalledWith(
      "biz-uuid",
      "cust-uuid",
      "ap@globex.test",
      "email_bounced",
    );
    expect(runRepo.stopRun).not.toHaveBeenCalled();
  });

  it("does nothing more on a retried batch (status already bounced)", async () => {
    const { useCase, messageRepo, runRepo, emailService } = build();
    messageRepo.updateStatus.mockResolvedValue(false);
    await useCase.execute({ externalMessageId: "re_abc" });

    expect(runRepo.stopActiveRunsForCustomer).not.toHaveBeenCalled();
    expect(runRepo.stopRun).not.toHaveBeenCalled();
    expect(emailService.send).not.toHaveBeenCalled();
  });

  it("names the customer, invoice, exact amount and bounced address, and links to the app", async () => {
    const { useCase, emailService } = build();
    await useCase.execute({ externalMessageId: "re_abc" });

    const sent = emailService.send.mock.calls[0][0];
    expect(sent.to).toBe("sandra@example.com");
    expect(sent.subject).toContain("Globex Ltd");
    expect(sent.subject).not.toContain("Acme Corp");
    expect(sent.html).toContain("Globex Ltd");
    expect(sent.html).toContain("INV-1042");
    expect(sent.html).toContain("$1,234.56");
    expect(sent.html).toContain("ap@globex.test");
    expect(sent.html).toContain("Follow-ups for this customer are stopped");
    expect(sent.html).toContain('href="https://app.example.test/invoices"');
  });

  it("says follow-ups are stopped and to restart from Nudge, not that they will resume", async () => {
    const { useCase, emailService } = build();
    await useCase.execute({ externalMessageId: "re_abc" });

    const html = emailService.send.mock.calls[0][0].html;
    expect(html).toContain("QuickBooks or Xero");
    expect(html).toContain("restart follow-ups from Nudge");
    expect(html).not.toMatch(/resume automated follow-ups/i);
  });

  it("stops just this run, with the invoice copy, when no run of the customer was stopped (address changed)", async () => {
    const { useCase, runRepo, emailService } = build();
    runRepo.stopActiveRunsForCustomer.mockResolvedValue(0);
    await useCase.execute({ externalMessageId: "re_abc" });

    expect(runRepo.stopRun).toHaveBeenCalledWith("run-uuid", "biz-uuid", "email_bounced");
    const html = emailService.send.mock.calls[0][0].html;
    expect(html).toContain("Follow-ups for this invoice are stopped");
    expect(html).not.toContain("for this customer are stopped");
  });

  it("stops just this run and still alerts when the recipient address is unknown", async () => {
    const { useCase, runRepo, emailService } = build({
      context: makeAlertContextRepo({ ...mockContext, recipientEmail: null }),
    });
    await useCase.execute({ externalMessageId: "re_abc" });

    expect(runRepo.stopActiveRunsForCustomer).not.toHaveBeenCalled();
    expect(runRepo.stopRun).toHaveBeenCalledWith("run-uuid", "biz-uuid", "email_bounced");
    expect(emailService.send).toHaveBeenCalledTimes(1);
  });

  it("leaves runs alone and sends no alert when the message went to the business itself", async () => {
    const { useCase, messageRepo, runRepo, emailService } = build({
      context: makeAlertContextRepo({ ...mockContext, recipientEmail: " Sender@Acme.test " }),
    });
    await useCase.execute({ externalMessageId: "re_abc" });

    expect(messageRepo.updateStatus).toHaveBeenCalledWith("msg-uuid", "biz-uuid", "bounced");
    expect(runRepo.stopActiveRunsForCustomer).not.toHaveBeenCalled();
    expect(runRepo.stopRun).not.toHaveBeenCalled();
    expect(emailService.send).not.toHaveBeenCalled();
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

  it("skips silently when message is not found", async () => {
    const messageRepo = makeMessageRepo(null);
    const runRepo = makeRunRepo();
    const emailService = makeEmailService();
    const useCase = new HandleEmailBouncedUseCase(
      messageRepo,
      runRepo,
      makeBusinessRepo(),
      emailService,
      makeAlertContextRepo(),
      makeConfig(),
    );

    await expect(useCase.execute({ externalMessageId: "re_unknown" })).resolves.not.toThrow();
    expect(runRepo.stopActiveRunsForCustomer).not.toHaveBeenCalled();
    expect(emailService.send).not.toHaveBeenCalled();
  });

  it("does not send an alert when the business has no entitled owner", async () => {
    const emailService = makeEmailService();
    const useCase = new HandleEmailBouncedUseCase(
      makeMessageRepo(),
      makeRunRepo(),
      makeBusinessRepo(null),
      emailService,
      makeAlertContextRepo(),
      makeConfig(),
    );
    await useCase.execute({ externalMessageId: "re_abc" });
    expect(emailService.send).not.toHaveBeenCalled();
  });

  it("continues when the alert email fails to send", async () => {
    const { useCase, emailService } = build();
    emailService.send.mockRejectedValue(new Error("resend down"));
    await expect(useCase.execute({ externalMessageId: "re_abc" })).resolves.not.toThrow();
  });
});
