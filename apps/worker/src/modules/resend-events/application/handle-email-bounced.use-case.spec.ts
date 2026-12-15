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
  it("marks the message bounced and stops ALL of the customer's runs in that business", async () => {
    const { useCase, messageRepo, runRepo } = build();
    await useCase.execute({ externalMessageId: "re_abc" });

    expect(messageRepo.updateStatus).toHaveBeenCalledWith("msg-uuid", "biz-uuid", "bounced");
    expect(runRepo.stopActiveRunsForCustomer).toHaveBeenCalledWith(
      "biz-uuid",
      "cust-uuid",
      "ap@globex.test",
      "email_bounced",
    );
  });

  it("falls back to stopping just the message's run when no alert context is found", async () => {
    const { useCase, runRepo, emailService } = build({ context: makeAlertContextRepo(null) });
    await useCase.execute({ externalMessageId: "re_abc" });

    expect(runRepo.stopActiveRunsForCustomer).not.toHaveBeenCalled();
    expect(runRepo.stopRun).toHaveBeenCalledWith("run-uuid", "biz-uuid", "email_bounced");
    expect(emailService.send).not.toHaveBeenCalled();
  });

  it("names the customer, invoice, whole-dollar amount and bounced address, and links to the app", async () => {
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
    expect(sent.html).toContain('href="https://app.example.test/invoices"');
  });

  it("says follow-ups are stopped and to restart from Nudge, not that they will resume", async () => {
    const { useCase, emailService } = build();
    await useCase.execute({ externalMessageId: "re_abc" });

    const html = emailService.send.mock.calls[0][0].html;
    expect(html).toContain("are stopped");
    expect(html).toContain("QuickBooks or Xero");
    expect(html).toContain("restart follow-ups from Nudge");
    expect(html).not.toMatch(/resume automated follow-ups/i);
  });

  it("escapes customer-controlled values in the alert HTML", async () => {
    const { useCase, emailService } = build({
      context: makeAlertContextRepo({
        ...mockContext,
        customerName: '<script>alert("x")</script> & Co',
        invoiceNumber: "<b>1</b>",
        recipientEmail: '"><img src=x>@evil.test',
        customerContactEmail: '"><img src=x>@evil.test',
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

  it("leaves the customer's runs alone and sends no alert for an owner-alert message", async () => {
    const { useCase, messageRepo, runRepo, emailService } = build({
      context: makeAlertContextRepo({ ...mockContext, isOwnerAlert: true }),
    });
    await useCase.execute({ externalMessageId: "re_abc" });

    expect(messageRepo.updateStatus).toHaveBeenCalledWith("msg-uuid", "biz-uuid", "bounced");
    expect(runRepo.stopActiveRunsForCustomer).not.toHaveBeenCalled();
    expect(runRepo.stopRun).not.toHaveBeenCalled();
    expect(emailService.send).not.toHaveBeenCalled();
  });

  it("leaves runs alone and sends no alert when the customer's address has since changed", async () => {
    const { useCase, runRepo, emailService } = build({
      context: makeAlertContextRepo({ ...mockContext, customerContactEmail: "new@globex.test" }),
    });
    await useCase.execute({ externalMessageId: "re_abc" });

    expect(runRepo.stopActiveRunsForCustomer).not.toHaveBeenCalled();
    expect(emailService.send).not.toHaveBeenCalled();
  });

  it("sends the alert once: a retried batch (status already bounced) sends nothing", async () => {
    const { useCase, messageRepo, emailService } = build();
    messageRepo.updateStatus.mockResolvedValue(false);
    await useCase.execute({ externalMessageId: "re_abc" });

    expect(emailService.send).not.toHaveBeenCalled();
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
    const messageRepo = makeMessageRepo();
    const emailService = makeEmailService();
    const useCase = new HandleEmailBouncedUseCase(
      messageRepo,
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
