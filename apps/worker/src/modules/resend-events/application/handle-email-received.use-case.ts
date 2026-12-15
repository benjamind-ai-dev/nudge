import { Inject, Injectable, Logger } from "@nestjs/common";
import { STOPPED_REASONS } from "@nudge/shared";
import {
  type ResendEventsCustomerRepository,
  RESEND_EVENTS_CUSTOMER_REPOSITORY,
} from "../domain/resend-events-customer.repository";
import {
  type ResendEventsSequenceRunRepository,
  RESEND_EVENTS_SEQUENCE_RUN_REPOSITORY,
} from "../domain/resend-events-sequence-run.repository";
import {
  type ResendEventsBusinessRepository,
  RESEND_EVENTS_BUSINESS_REPOSITORY,
} from "../domain/resend-events-business.repository";
import {
  type ResendEventsMessageRepository,
  RESEND_EVENTS_MESSAGE_REPOSITORY,
} from "../domain/resend-events-message.repository";
import {
  type EmailService,
  EMAIL_SERVICE,
} from "../../message-send/domain/email.service";

const ALERTS_FROM = "Nudge <alerts@paynudge.net>";

export interface HandleEmailReceivedInput {
  fromEmail: string;
  replyBody: string;
  /** Message id from our signed Reply-To tag (`replies+<id>.<sig>@...`), or null. */
  replyToMessageId: string | null;
}

@Injectable()
export class HandleEmailReceivedUseCase {
  private readonly logger = new Logger(HandleEmailReceivedUseCase.name);

  constructor(
    @Inject(RESEND_EVENTS_CUSTOMER_REPOSITORY)
    private readonly customerRepo: ResendEventsCustomerRepository,
    @Inject(RESEND_EVENTS_SEQUENCE_RUN_REPOSITORY)
    private readonly runRepo: ResendEventsSequenceRunRepository,
    @Inject(RESEND_EVENTS_BUSINESS_REPOSITORY)
    private readonly businessRepo: ResendEventsBusinessRepository,
    @Inject(RESEND_EVENTS_MESSAGE_REPOSITORY)
    private readonly messageRepo: ResendEventsMessageRepository,
    @Inject(EMAIL_SERVICE)
    private readonly emailService: EmailService,
  ) {}

  async execute(input: HandleEmailReceivedInput): Promise<void> {
    if (input.replyToMessageId) {
      const handled = await this.handleTaggedReply(input, input.replyToMessageId);
      if (handled) return;
    }
    await this.handleUntaggedReply(input);
  }

  /**
   * The reply names the exact email it answers. Record it on that email, and
   * stop every active run for that customer in that business only: a client
   * who replied should not keep getting reminders on their other invoices,
   * and other businesses that bill the same client are untouched.
   * Returns false when the tag is unknown, so the caller falls back.
   */
  private async handleTaggedReply(
    input: HandleEmailReceivedInput,
    messageId: string,
  ): Promise<boolean> {
    const target = await this.messageRepo.findReplyTarget(messageId);
    if (!target) {
      this.logger.warn({
        msg: "Reply tag names an unknown message — falling back to sender match",
        event: "reply_tag_unknown",
        messageId,
      });
      return false;
    }

    if (target.recipientEmail?.toLowerCase() !== input.fromEmail.toLowerCase()) {
      // Legitimate (a colleague replying, a forwarded thread); the tag is signed.
      this.logger.log({
        msg: "Tagged reply came from an address other than the original recipient",
        event: "reply_from_other_address",
        messageId,
        businessId: target.businessId,
      });
    }

    // A retried job must not record the reply or alert the owner twice.
    if (target.replyBody === input.replyBody) {
      this.logger.log({
        msg: "Reply already recorded — skipping duplicate delivery",
        event: "reply_duplicate",
        messageId,
        businessId: target.businessId,
      });
      return true;
    }

    const runs = await this.customerRepo.findActiveRunsForCustomer(
      target.businessId,
      target.customerId,
    );

    // Record and alert even with nothing active (already stopped, paused or
    // completed): the owner still needs to know the client wrote back.
    await this.recordReply({ id: target.messageId, businessId: target.businessId }, input);
    for (const run of runs) {
      await this.runRepo.stopRun(run.runId, run.businessId, STOPPED_REASONS.CLIENT_REPLIED);
    }
    await this.alertOwner(
      target.businessId,
      target.companyName,
      input.fromEmail,
      runs.length > 0,
    );

    this.logger.log({
      msg: "Sequence runs stopped due to customer reply",
      event: "client_replied",
      matchedBy: "reply_tag",
      businessId: target.businessId,
      stoppedCount: runs.length,
    });
    return true;
  }

  /** No usable tag (emails sent before tagging): match runs by sender address. */
  private async handleUntaggedReply(input: HandleEmailReceivedInput): Promise<void> {
    const runs = await this.customerRepo.findActiveRunsByContactEmail(input.fromEmail);

    if (runs.length === 0) {
      this.logger.warn({
        msg: "No active runs found for reply sender — skipping",
        event: "reply_no_active_runs",
      });
      return;
    }

    for (const run of runs) {
      // The run's latest sent email is the best guess at what they replied to.
      // Message work happens before stopRun so it runs against an unambiguous
      // run state. With no sent email we still stop and alert, without a draft.
      const sentMessage = await this.messageRepo.findLatestSentEmailForRun(run.runId);
      if (sentMessage?.replyBody === input.replyBody) {
        this.logger.log({
          msg: "Reply already recorded — skipping duplicate delivery",
          event: "reply_duplicate",
          runId: run.runId,
          businessId: run.businessId,
        });
        continue;
      }
      if (sentMessage) {
        await this.recordReply(sentMessage, input);
      } else {
        this.logger.warn({
          msg: "Reply received for run with no sent email — skipping draft",
          event: "reply_no_sent_email",
          runId: run.runId,
          businessId: run.businessId,
        });
      }

      await this.runRepo.stopRun(run.runId, run.businessId, STOPPED_REASONS.CLIENT_REPLIED);
      await this.alertOwner(run.businessId, run.companyName, input.fromEmail, true);
    }

    this.logger.log({
      msg: "Sequence runs stopped due to customer reply",
      event: "client_replied",
      matchedBy: "sender_address",
      stoppedCount: runs.length,
    });
  }

  /**
   * Saves the reply on the message. No AI draft is generated: replying from
   * inside Nudge is not at launch (re-enable with RD-13).
   */
  private async recordReply(
    message: { id: string; businessId: string },
    input: HandleEmailReceivedInput,
  ): Promise<void> {
    await this.messageRepo.markReplied(message.id, message.businessId, input.replyBody, new Date());
  }

  private async alertOwner(
    businessId: string,
    companyName: string,
    fromEmail: string,
    sequenceStopped: boolean,
  ): Promise<void> {
    const business = await this.businessRepo.findWithOwner(businessId);
    if (!business) return;

    try {
      await this.emailService.send({
        from: ALERTS_FROM,
        to: business.ownerEmail,
        subject: `${companyName} replied to your follow-up`,
        html: `<p><strong>${companyName}</strong> replied to your follow-up email from <strong>${fromEmail}</strong>.${sequenceStopped ? " Their sequence has been stopped." : ""}</p><p>Log in to Nudge to view the reply and take next steps.</p>`,
      });
    } catch (err) {
      this.logger.error({
        msg: "Failed to send reply alert email — continuing",
        event: "reply_alert_failed",
        error: err instanceof Error ? err.message : String(err),
        businessId,
      });
    }
  }
}
