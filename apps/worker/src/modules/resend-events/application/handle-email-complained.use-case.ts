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
  type ResendEventsDeliveryProblemRepository,
  RESEND_EVENTS_DELIVERY_PROBLEM_REPOSITORY,
} from "../domain/resend-events-delivery-problem.repository";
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

export interface HandleEmailComplainedInput {
  externalMessageId: string;
}

@Injectable()
export class HandleEmailComplainedUseCase {
  private readonly logger = new Logger(HandleEmailComplainedUseCase.name);

  constructor(
    @Inject(RESEND_EVENTS_MESSAGE_REPOSITORY)
    private readonly messageRepo: ResendEventsMessageRepository,
    @Inject(RESEND_EVENTS_DELIVERY_PROBLEM_REPOSITORY)
    private readonly problemRepo: ResendEventsDeliveryProblemRepository,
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

    // Recorded at send time: this message went to the business owner, not the
    // customer. Mark its status and leave every run alone; no alert.
    if (message.isOwnerAlert) {
      const outcome = await this.problemRepo.record({
        messageId: message.id,
        businessId: message.businessId,
        problem: "complained",
        customer: null,
        runId: null,
        runAction: "stop",
        reason: STOPPED_REASONS.SPAM_COMPLAINT,
      });
      if (outcome.transitioned) {
        this.logger.log({
          msg: "Spam complaint on an owner-alert message — runs untouched, no alert",
          messageId: message.id,
          businessId: message.businessId,
        });
      }
      return;
    }

    const context = await this.alertContextRepo.findForMessage(message.id, message.businessId);

    // Stopped, not paused: a complaint needs a human and must not count as
    // "being followed up". Customer-wide while the address is still theirs;
    // otherwise (address changed or unknown) only this run.
    // One transaction: the status change and the run stop/pause commit together.
    // A retried batch finds the status already set and does nothing more.
    const outcome = await this.problemRepo.record({
      messageId: message.id,
      businessId: message.businessId,
      problem: "complained",
      customer: context?.recipientEmail
        ? { customerId: context.customerId, contactEmail: context.recipientEmail }
        : null,
      runId: message.sequenceRunId,
      runAction: "stop",
      reason: STOPPED_REASONS.SPAM_COMPLAINT,
    });
    if (!outcome.transitioned) return;

    const business = context ? await this.businessRepo.findWithOwner(message.businessId) : null;

    // The alert goes out after the commit. A crash between the two loses the
    // alert but never the stop; the failure is logged below.
    if (business && context) {
      try {
        await this.emailService.send({
          from: ALERTS_FROM,
          to: business.ownerEmail,
          subject: `Action needed: ${context.customerName} marked your email as spam`,
          html: renderOwnerAlertEmail({
            paragraphs: [
              "Your customer marked a follow-up email as spam. " +
                (outcome.customerWide
                  ? "Follow-ups for this customer are stopped and will not restart on their own. This includes any follow-ups you had paused."
                  : outcome.runsAffected > 0
                    ? "Follow-ups for this invoice are stopped and will not restart on their own."
                    : "Follow-ups were already stopped or paused for this invoice."),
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
