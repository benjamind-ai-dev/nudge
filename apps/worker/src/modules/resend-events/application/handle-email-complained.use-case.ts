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
  wentToBusinessOwner,
} from "../domain/resend-events-alert-context.repository";
import {
  type EmailService,
  EMAIL_SERVICE,
} from "../../message-send/domain/email.service";

const ALERTS_FROM = "Nudge <alerts@paynudge.net>";

export interface HandleEmailComplainedInput {
  externalMessageId: string;
}

@Injectable()
export class HandleEmailComplainedUseCase {
  private readonly logger = new Logger(HandleEmailComplainedUseCase.name);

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

  async execute(input: HandleEmailComplainedInput): Promise<void> {
    const message = await this.messageRepo.findByExternalId(input.externalMessageId);

    if (!message) {
      this.logger.warn({
        msg: "No message found for Resend external ID — skipping complained event",
        externalMessageId: input.externalMessageId,
      });
      return;
    }

    // Retried webhook batch: the status is already set and everything below already ran.
    // (messages.status has no "complained" value, so a complaint is stored as "failed".)
    const transitioned = await this.messageRepo.updateStatus(message.id, message.businessId, "failed");
    if (!transitioned) return;

    const context = await this.alertContextRepo.findForMessage(message.id, message.businessId);

    if (context && wentToBusinessOwner(context)) {
      this.logger.log({
        msg: "Spam complaint on an owner-alert message — customer runs untouched, no alert",
        messageId: message.id,
        businessId: message.businessId,
      });
      return;
    }

    // Stopped, not paused: a complaint needs a human and must not count as
    // "being followed up". Customer-wide while the address is still theirs;
    // otherwise (address changed or unknown) only this run.
    const customerWide = context?.recipientEmail
      ? (await this.runRepo.stopActiveRunsForCustomer(
          message.businessId,
          context.customerId,
          context.recipientEmail,
          STOPPED_REASONS.SPAM_COMPLAINT,
        )) > 0
      : false;
    if (!customerWide && message.sequenceRunId) {
      await this.runRepo.stopRun(message.sequenceRunId, message.businessId, STOPPED_REASONS.SPAM_COMPLAINT);
    }

    const business = context ? await this.businessRepo.findWithOwner(message.businessId) : null;

    if (business && context) {
      try {
        await this.emailService.send({
          from: ALERTS_FROM,
          to: business.ownerEmail,
          subject: `Action needed: ${context.customerName} marked your email as spam`,
          html: renderOwnerAlertEmail({
            paragraphs: [
              customerWide
                ? "Your customer marked a follow-up email as spam. Follow-ups for this customer are stopped and will not restart on their own."
                : "Your customer marked a follow-up email as spam. Follow-ups for this invoice are stopped and will not restart on their own.",
              "You may want to reach out through a different channel, such as a phone call.",
            ],
            details: context,
            linkUrl: `${this.config.get("FRONTEND_URL", { infer: true })}/invoices`,
            linkLabel: "Open Nudge",
          }),
        });
      } catch (err) {
        this.logger.error({
          msg: "Failed to send spam alert email — continuing",
          event: "spam_alert_failed",
          error: err instanceof Error ? err.message : String(err),
          businessId: message.businessId,
        });
      }
    }

    this.logger.log({
      msg: "Email spam complaint handled",
      messageId: message.id,
      externalMessageId: input.externalMessageId,
      sequenceRunId: message.sequenceRunId,
    });
  }
}
