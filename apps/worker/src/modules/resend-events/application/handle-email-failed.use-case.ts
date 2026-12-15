import { Inject, Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Env } from "../../../common/config/env.schema";
import { renderOwnerAlertEmail } from "../../../common/email/owner-alert-email";
import {
  type ResendEventsMessageRepository,
  RESEND_EVENTS_MESSAGE_REPOSITORY,
} from "../domain/resend-events-message.repository";
import {
  type ResendEventsBusinessRepository,
  RESEND_EVENTS_BUSINESS_REPOSITORY,
} from "../domain/resend-events-business.repository";
import {
  type ResendEventsAlertContextRepository,
  RESEND_EVENTS_ALERT_CONTEXT_REPOSITORY,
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

    await this.messageRepo.updateStatus(message.id, message.businessId, "failed");

    const context = await this.alertContextRepo.findForMessage(message.id, message.businessId);
    const business = await this.businessRepo.findWithOwner(message.businessId);

    if (business && context) {
      try {
        await this.emailService.send({
          from: ALERTS_FROM,
          to: business.ownerEmail,
          subject: `Action needed: email to ${context.customerName} was not sent`,
          html: renderOwnerAlertEmail({
            paragraphs: [
              "Your follow-up email could not be sent, so it never reached your customer.",
              "Check the customer's email address and your follow-ups in Nudge.",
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
