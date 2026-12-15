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
  it("marks the message failed and stops only that message's own run with email_failed", async () => {
    const { useCase, messageRepo, runRepo } = build();
    await useCase.execute({ externalMessageId: "re_abc" });

    expect(messageRepo.updateStatus).toHaveBeenCalledWith("msg-uuid", "biz-uuid", "failed");
    expect(runRepo.stopRun).toHaveBeenCalledWith("run-uuid", "biz-uuid", "email_failed");
    expect(runRepo.stopActiveRunsForCustomer).not.toHaveBeenCalled();
  });

  it("sends one alert about this invoice, without blaming the address", async () => {
    const { useCase, emailService } = build();
    await useCase.execute({ externalMessageId: "re_abc" });

    expect(emailService.send).toHaveBeenCalledTimes(1);
    const sent = emailService.send.mock.calls[0][0];
    expect(sent.to).toBe("sandra@example.com");
    expect(sent.subject).toContain("Globex Ltd");
    expect(sent.html).toContain("This email wasn&#39;t sent.");
    expect(sent.html).toContain("Follow-ups for this invoice are paused until you restart them from Nudge.");
    expect(sent.html).toContain("INV-1042");
    expect(sent.html).toContain("$1,234.56");
    expect(sent.html).not.toContain("QuickBooks");
    expect(sent.html).toContain('href="https://app.example.test/invoices"');
  });

  it("does nothing more on a retried batch (status already failed)", async () => {
    const { useCase, messageRepo, runRepo, emailService } = build();
    messageRepo.updateStatus.mockResolvedValue(false);
    await useCase.execute({ externalMessageId: "re_abc" });

    expect(runRepo.stopRun).not.toHaveBeenCalled();
    expect(emailService.send).not.toHaveBeenCalled();
  });

  it("leaves runs alone and sends no alert when the message went to the business", async () => {
    const { useCase, runRepo, emailService } = build(
      makeAlertContextRepo({ ...mockContext, recipientEmail: "Sender@acme.test" }),
    );
    await useCase.execute({ externalMessageId: "re_abc" });

    expect(runRepo.stopRun).not.toHaveBeenCalled();
    expect(emailService.send).not.toHaveBeenCalled();
  });

  it("skips silently, without alerting, when message is not found", async () => {
    const { useCase, messageRepo, runRepo, emailService } = build(
      makeAlertContextRepo(),
      makeMessageRepo(null),
    );
    await expect(useCase.execute({ externalMessageId: "re_unknown" })).resolves.not.toThrow();
    expect(messageRepo.updateStatus).not.toHaveBeenCalled();
    expect(runRepo.stopRun).not.toHaveBeenCalled();
    expect(emailService.send).not.toHaveBeenCalled();
  });

  it("still succeeds when the alert email fails to send", async () => {
    const { useCase, emailService } = build();
    emailService.send.mockRejectedValue(new Error("resend down"));
    await expect(useCase.execute({ externalMessageId: "re_abc" })).resolves.not.toThrow();
  });
});
