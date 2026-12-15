import { HandleEmailComplainedUseCase } from "./handle-email-complained.use-case";
import {
  mockContext,
  makeAlertContextRepo,
  makeBusinessRepo,
  makeConfig,
  makeEmailService,
  makeMessageRepo,
  makeRunRepo,
} from "./owner-alert-test-helpers";

function build(context = makeAlertContextRepo()) {
  const messageRepo = makeMessageRepo();
  const runRepo = makeRunRepo();
  const emailService = makeEmailService();
  const useCase = new HandleEmailComplainedUseCase(
    messageRepo,
    runRepo,
    makeBusinessRepo(),
    emailService,
    context,
    makeConfig(),
  );
  return { useCase, messageRepo, runRepo, emailService };
}

describe("HandleEmailComplainedUseCase", () => {
  it("stops (not pauses) all of the customer's runs with the spam_complaint reason", async () => {
    const { useCase, messageRepo, runRepo } = build();
    await useCase.execute({ externalMessageId: "re_abc" });

    expect(messageRepo.updateStatus).toHaveBeenCalledWith("msg-uuid", "biz-uuid", "complained");
    expect(runRepo.stopActiveRunsForCustomer).toHaveBeenCalledWith(
      "biz-uuid",
      "cust-uuid",
      "ap@globex.test",
      "spam_complaint",
    );
    expect(runRepo.pauseRun).not.toHaveBeenCalled();
  });

  it("does nothing more on a retried batch", async () => {
    const { useCase, messageRepo, runRepo, emailService } = build();
    messageRepo.updateStatus.mockResolvedValue(false);
    await useCase.execute({ externalMessageId: "re_abc" });

    expect(runRepo.stopActiveRunsForCustomer).not.toHaveBeenCalled();
    expect(emailService.send).not.toHaveBeenCalled();
  });

  it("names the customer, invoice and amount, says follow-ups are stopped, and links to the app", async () => {
    const { useCase, emailService } = build();
    await useCase.execute({ externalMessageId: "re_abc" });

    const sent = emailService.send.mock.calls[0][0];
    expect(sent.to).toBe("sandra@example.com");
    expect(sent.subject).toContain("Globex Ltd");
    expect(sent.html).toContain("INV-1042");
    expect(sent.html).toContain("$1,234.56");
    expect(sent.html).toContain("Follow-ups for this customer are stopped");
    expect(sent.html).not.toMatch(/paused/i);
    expect(sent.html).toContain('href="https://app.example.test/invoices"');
  });

  it("still stops this run and alerts (invoice copy) when the address changed or is unknown", async () => {
    const { useCase, runRepo, emailService } = build(
      makeAlertContextRepo({ ...mockContext, recipientEmail: null }),
    );
    await useCase.execute({ externalMessageId: "re_abc" });

    expect(runRepo.stopRun).toHaveBeenCalledWith("run-uuid", "biz-uuid", "spam_complaint");
    expect(runRepo.pauseRun).not.toHaveBeenCalled();
    expect(emailService.send.mock.calls[0][0].html).toContain("Follow-ups for this invoice are stopped");
  });

  it("leaves the customer's runs alone and sends no alert when the message went to the business", async () => {
    const { useCase, runRepo, emailService } = build(
      makeAlertContextRepo({ ...mockContext, recipientEmail: "sender@acme.test" }),
    );
    await useCase.execute({ externalMessageId: "re_abc" });

    expect(runRepo.stopActiveRunsForCustomer).not.toHaveBeenCalled();
    expect(runRepo.stopRun).not.toHaveBeenCalled();
    expect(emailService.send).not.toHaveBeenCalled();
  });

  it("skips silently when message is not found", async () => {
    const runRepo = makeRunRepo();
    const useCase = new HandleEmailComplainedUseCase(
      makeMessageRepo(null),
      runRepo,
      makeBusinessRepo(),
      makeEmailService(),
      makeAlertContextRepo(),
      makeConfig(),
    );
    await expect(useCase.execute({ externalMessageId: "re_x" })).resolves.not.toThrow();
    expect(runRepo.stopActiveRunsForCustomer).not.toHaveBeenCalled();
  });

  it("continues when the alert email fails to send", async () => {
    const { useCase, emailService } = build();
    emailService.send.mockRejectedValue(new Error("resend down"));
    await expect(useCase.execute({ externalMessageId: "re_abc" })).resolves.not.toThrow();
  });
});
