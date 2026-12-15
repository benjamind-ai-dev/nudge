import { HandleEmailFailedUseCase } from "./handle-email-failed.use-case";
import {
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
  const useCase = new HandleEmailFailedUseCase(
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

describe("HandleEmailFailedUseCase", () => {
  it("marks the message failed and pauses only that message's own run with email_failed", async () => {
    const { useCase, problemRepo } = build();
    await useCase.execute({ externalMessageId: "re_abc" });

    expect(problemRepo.record).toHaveBeenCalledWith({
      messageId: "msg-uuid",
      businessId: "biz-uuid",
      problem: "failed",
      customer: null,
      runId: "run-uuid",
      runAction: "pause",
      reason: "email_failed",
    });
  });

  it("sends one alert about this invoice, without blaming the address", async () => {
    const { useCase, emailService } = build();
    await useCase.execute({ externalMessageId: "re_abc" });

    expect(emailService.send).toHaveBeenCalledTimes(1);
    const sent = emailService.send.mock.calls[0][0];
    expect(sent.subject).toContain("Globex Ltd");
    expect(sent.html).toContain("This email wasn&#39;t sent.");
    expect(sent.html).toContain("Follow-ups for this invoice are paused until you restart them from Nudge.");
    expect(sent.html).toContain("INV-1042");
    expect(sent.html).toContain("$1,234.56");
    expect(sent.html).not.toContain("QuickBooks");
    expect(sent.html).toContain('href="https://app.example.test/invoices"');
  });

  it("never claims a pause that did not happen", async () => {
    const { useCase, emailService } = build({
      problemRepo: makeProblemRepo({ transitioned: true, customerWide: false, runsAffected: 0 }),
    });
    await useCase.execute({ externalMessageId: "re_abc" });

    const html = emailService.send.mock.calls[0][0].html;
    expect(html).toContain("Follow-ups were already stopped or paused for this invoice.");
    expect(html).not.toContain("are paused until");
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
