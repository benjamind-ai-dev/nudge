import { HandleEmailFailedUseCase } from "./handle-email-failed.use-case";
import {
  mockContext,
  makeAlertContextRepo,
  makeBusinessRepo,
  makeConfig,
  makeEmailService,
  makeMessageRepo,
  makeRunRepo,
} from "./owner-alert-test-helpers";

function build(context = makeAlertContextRepo(), messageRepo = makeMessageRepo()) {
  const runRepo = makeRunRepo();
  const emailService = makeEmailService();
  const useCase = new HandleEmailFailedUseCase(
    messageRepo,
    runRepo,
    makeBusinessRepo(),
    emailService,
    context,
    makeConfig(),
  );
  return { useCase, messageRepo, runRepo, emailService };
}

describe("HandleEmailFailedUseCase", () => {
  it("marks the message failed and stops all of the customer's runs with email_failed", async () => {
    const { useCase, messageRepo, runRepo } = build();
    await useCase.execute({ externalMessageId: "re_abc" });

    expect(messageRepo.updateStatus).toHaveBeenCalledWith("msg-uuid", "biz-uuid", "failed");
    expect(runRepo.stopActiveRunsForCustomer).toHaveBeenCalledWith(
      "biz-uuid",
      "cust-uuid",
      "ap@globex.test",
      "email_failed",
    );
  });

  it("alerts the owner, naming the customer, invoice and exact amount, saying follow-ups are stopped, with a link", async () => {
    const { useCase, emailService } = build();
    await useCase.execute({ externalMessageId: "re_abc" });

    expect(emailService.send).toHaveBeenCalledTimes(1);
    const sent = emailService.send.mock.calls[0][0];
    expect(sent.to).toBe("sandra@example.com");
    expect(sent.subject).toContain("Globex Ltd");
    expect(sent.html).toContain("INV-1042");
    expect(sent.html).toContain("$1,234.56");
    expect(sent.html).toContain("are stopped");
    expect(sent.html).toContain("QuickBooks or Xero");
    expect(sent.html).toContain('href="https://app.example.test/invoices"');
  });

  it("leaves the customer's runs alone and sends no alert for an owner-alert message", async () => {
    const { useCase, messageRepo, runRepo, emailService } = build(
      makeAlertContextRepo({ ...mockContext, isOwnerAlert: true }),
    );
    await useCase.execute({ externalMessageId: "re_abc" });

    expect(messageRepo.updateStatus).toHaveBeenCalledWith("msg-uuid", "biz-uuid", "failed");
    expect(runRepo.stopActiveRunsForCustomer).not.toHaveBeenCalled();
    expect(emailService.send).not.toHaveBeenCalled();
  });

  it("sends the alert once: a retried batch (status already failed) sends nothing", async () => {
    const { useCase, messageRepo, emailService } = build();
    messageRepo.updateStatus.mockResolvedValue(false);
    await useCase.execute({ externalMessageId: "re_abc" });

    expect(emailService.send).not.toHaveBeenCalled();
  });

  it("skips silently, without alerting, when message is not found", async () => {
    const { useCase, messageRepo, runRepo, emailService } = build(
      makeAlertContextRepo(),
      makeMessageRepo(null),
    );
    await expect(useCase.execute({ externalMessageId: "re_unknown" })).resolves.not.toThrow();
    expect(messageRepo.updateStatus).not.toHaveBeenCalled();
    expect(runRepo.stopActiveRunsForCustomer).not.toHaveBeenCalled();
    expect(emailService.send).not.toHaveBeenCalled();
  });

  it("still succeeds when the alert email fails to send", async () => {
    const { useCase, emailService } = build();
    emailService.send.mockRejectedValue(new Error("resend down"));
    await expect(useCase.execute({ externalMessageId: "re_abc" })).resolves.not.toThrow();
  });
});
