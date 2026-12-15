import { HandleEmailFailedUseCase } from "./handle-email-failed.use-case";
import {
  makeAlertContextRepo,
  makeBusinessRepo,
  makeConfig,
  makeEmailService,
  makeMessageRepo,
} from "./owner-alert-test-helpers";

function build(message = makeMessageRepo()) {
  const emailService = makeEmailService();
  const useCase = new HandleEmailFailedUseCase(
    message,
    makeBusinessRepo(),
    emailService,
    makeAlertContextRepo(),
    makeConfig(),
  );
  return { useCase, message, emailService };
}

describe("HandleEmailFailedUseCase", () => {
  it("updates message status to failed", async () => {
    const { useCase, message } = build();
    await useCase.execute({ externalMessageId: "re_abc" });
    expect(message.updateStatus).toHaveBeenCalledWith("msg-uuid", "biz-uuid", "failed");
  });

  it("alerts the owner, naming the customer, invoice and amount, with a link to the app", async () => {
    const { useCase, emailService } = build();
    await useCase.execute({ externalMessageId: "re_abc" });

    expect(emailService.send).toHaveBeenCalledTimes(1);
    const sent = emailService.send.mock.calls[0][0];
    expect(sent.to).toBe("sandra@example.com");
    expect(sent.subject).toContain("Globex Ltd");
    expect(sent.html).toContain("INV-1042");
    expect(sent.html).toContain("$1,235");
    expect(sent.html).toContain('href="https://app.example.test/invoices"');
  });

  it("skips silently, without alerting, when message is not found", async () => {
    const { useCase, message, emailService } = build(makeMessageRepo(null));
    await expect(useCase.execute({ externalMessageId: "re_unknown" })).resolves.not.toThrow();
    expect(message.updateStatus).not.toHaveBeenCalled();
    expect(emailService.send).not.toHaveBeenCalled();
  });

  it("still succeeds when the alert email fails to send", async () => {
    const { useCase, emailService } = build();
    emailService.send.mockRejectedValue(new Error("resend down"));
    await expect(useCase.execute({ externalMessageId: "re_abc" })).resolves.not.toThrow();
  });
});
