import { Inject, Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { STOPPED_REASONS } from "@nudge/shared";
import type { Env } from "../../../common/config/env.schema";
import { renderOwnerAlertEmail } from "../../../common/email/owner-alert-email";
import {
  type ResendEventsMessageRepository,
  RESEND_EVENTS_MESSAGE_REPOSITORY,
} from "../domain/resend-events-message.repository";
import {
  type ResendEventsSequenceRunRepository,
  RESEND_EVENTS_SEQUENCE_RUN_REPOSITORY,
} from "../domain/resend-events-sequence-run.repository";
import {
  type ResendEventsBusinessRepository,
  RESEND_EVENTS_BUSINESS_REPOSITORY,
} from "../domain/resend-events-business.repository";
import {
  type ResendEventsAlertContextRepository,
  RESEND_EVENTS_ALERT_CONTEXT_REPOSITORY,
  classifyEmailProblem,
} from "../domain/resend-events-alert-context.repository";
import {
  type EmailService,
  EMAIL_SERVICE,
} from "../../message-send/domain/email.service";

const ALERTS_FROM = "Nudge <alerts@paynudge.net>";

export interface HandleEmailFailedInput {
  externalMessageId: string;
}

@Injectable()
export class HandleEmailFailedUseCase {
  private readonly logger = new Logger(HandleEmailFailedUseCase.name);

  constructor(
    @Inject(RESEND_EVENTS_MESSAGE_REPOSITORY)
    private readonly messageRepo: ResendEventsMessageRepository,
    @Inject(RESEND_EVENTS_SEQUENCE_RUN_REPOSITORY)
    private readonly runRepo: ResendEventsSequenceRunRepository,
    @Inject(RESEND_EVENTS_BUSINESS_REPOSITORY)
    private readonly businessRepo: ResendEventsBusinessRepository,
    @Inject(EMAIL_SERVICE)
    private readonly emailService: EmailService,
    @Inject(RESEND_EVENTS_ALERT_CONTEXT_REPOSITORY)
    private readonly alertContextRepo: ResendEventsAlertContextRepository,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async execute(input: HandleEmailFailedInput): Promise<void> {
    const message = await this.messageRepo.findByExternalId(input.externalMessageId);

    if (!message) {
      this.logger.warn({
        msg: "No message found for Resend external ID — skipping failed event",
        externalMessageId: input.externalMessageId,
      });
      return;
    }

    const context = await this.alertContextRepo.findForMessage(message.id, message.businessId);
    const scope = context ? classifyEmailProblem(context) : null;

    // A failed send leaves the run active, so every later step would fail and
    // alert again: treat it like a bounce for this customer.
    if (context && scope?.kind === "customer") {
      await this.runRepo.stopActiveRunsForCustomer(
        message.businessId,
        context.customerId,
        scope.address,
        STOPPED_REASONS.EMAIL_FAILED,
      );
    } else if (!context && message.sequenceRunId) {
      await this.runRepo.stopRun(message.sequenceRunId, message.businessId, STOPPED_REASONS.EMAIL_FAILED);
    }

    // false on a retried webhook batch: the alert must go out once only.
    const transitioned = await this.messageRepo.updateStatus(message.id, message.businessId, "failed");

    if (scope && scope.kind !== "customer") {
      this.logger.log({
        msg:
          scope.kind === "owner_alert"
            ? "Failed send on an owner-alert message — customer runs untouched, no alert"
            : "Failed send for an address the customer no longer has — customer runs untouched, no alert",
        messageId: message.id,
        businessId: message.businessId,
      });
    }

    const business =
      transitioned && context && scope?.kind === "customer"
        ? await this.businessRepo.findWithOwner(message.businessId)
        : null;

    if (business && context) {
      try {
        await this.emailService.send({
          from: ALERTS_FROM,
          to: business.ownerEmail,
          subject: `Action needed: email to ${context.customerName} was not sent`,
          html: renderOwnerAlertEmail({
            paragraphs: [
              "Your follow-up email could not be sent, so it never reached your customer. Follow-ups for this customer are stopped.",
              "Check their email address in QuickBooks or Xero, then restart follow-ups from Nudge.",
            ],
            details: context,
            linkUrl: `${this.config.get("FRONTEND_URL", { infer: true })}/invoices`,
            linkLabel: "Open Nudge",
          }),
        });
      } catch (err) {
        this.logger.error({
          msg: "Failed to send failed-email alert — continuing",
          event: "failed_alert_failed",
          error: err instanceof Error ? err.message : String(err),
          businessId: message.businessId,
        });
      }
    }

    this.logger.log({
      msg: "Message marked as failed",
      messageId: message.id,
      externalMessageId: input.externalMessageId,
    });
  }
}
