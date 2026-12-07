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
  type SentEmailMessage,
  RESEND_EVENTS_MESSAGE_REPOSITORY,
} from "../domain/resend-events-message.repository";
import {
  type AiDraftProducer,
  AI_DRAFT_PRODUCER,
} from "../domain/ai-draft.producer";
import {
  type EmailService,
  EMAIL_SERVICE,
} from "../../message-send/domain/email.service";

const ALERTS_FROM = "Nudge <alerts@paynudge.net>";

export interface HandleEmailReceivedInput {
  fromEmail: string;
  replyBody: string;
  /** Message id from our tagged Reply-To (`replies+<id>@...`), or null if absent. */
  replyToMessageId: string | null;
}

interface RunToStop {
  runId: string;
  businessId: string;
  companyName: string;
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
    @Inject(AI_DRAFT_PRODUCER)
    private readonly aiDraftProducer: AiDraftProducer,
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
   * The reply names the exact email it answers: act on that one run only.
   * Returns false when the tag is unknown, so the caller falls back to
   * matching by sender address.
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
      // Legitimate (a colleague replying, a forwarded thread); logged for visibility.
      this.logger.log({
        msg: "Tagged reply came from an address other than the original recipient",
        event: "reply_from_other_address",
        messageId,
        businessId: target.businessId,
      });
    }

    if (!target.runActive) {
      this.logger.log({
        msg: "Reply for a run that is no longer active — nothing to stop",
        event: "reply_run_inactive",
        messageId,
        businessId: target.businessId,
      });
      return true;
    }

    await this.stopRunForReply(
      { runId: target.runId, businessId: target.businessId, companyName: target.companyName },
      { id: target.messageId, businessId: target.businessId },
      input,
    );
    this.logger.log({
      msg: "Sequence run stopped due to customer reply",
      event: "client_replied",
      matchedBy: "reply_tag",
      stoppedCount: 1,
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
      const sentMessage = await this.messageRepo.findLatestSentEmailForRun(run.runId);
      await this.stopRunForReply(run, sentMessage, input);
    }

    this.logger.log({
      msg: "Sequence runs stopped due to customer reply",
      event: "client_replied",
      matchedBy: "sender_address",
      stoppedCount: runs.length,
    });
  }

  /**
   * Records the reply on the message, enqueues an AI draft, stops the run and
   * alerts the owner. Message work happens before stopRun so it runs against an
   * unambiguous run state. With no sent email we still stop and alert, without a draft.
   */
  private async stopRunForReply(
    run: RunToStop,
    sentMessage: SentEmailMessage | null,
    input: HandleEmailReceivedInput,
  ): Promise<void> {
    const repliedAt = new Date();

    if (sentMessage) {
      await this.messageRepo.markReplied(
        sentMessage.id,
        sentMessage.businessId,
        input.replyBody,
        repliedAt,
      );

      try {
        await this.aiDraftProducer.enqueue(sentMessage.id, sentMessage.businessId);
      } catch (err) {
        this.logger.error({
          msg: "Failed to enqueue ai-draft job — continuing",
          event: "ai_draft_enqueue_failed",
          error: err instanceof Error ? err.message : String(err),
          messageId: sentMessage.id,
          businessId: sentMessage.businessId,
        });
      }
    } else {
      this.logger.warn({
        msg: "Reply received for run with no sent email — skipping draft",
        event: "reply_no_sent_email",
        runId: run.runId,
        businessId: run.businessId,
      });
    }

    await this.runRepo.stopRun(run.runId, run.businessId, STOPPED_REASONS.CLIENT_REPLIED);

    const business = await this.businessRepo.findWithOwner(run.businessId);
    if (!business) return;

    try {
      await this.emailService.send({
        from: ALERTS_FROM,
        to: business.ownerEmail,
        subject: `${run.companyName} replied to your follow-up`,
        html: `<p><strong>${run.companyName}</strong> replied to your follow-up email from <strong>${input.fromEmail}</strong>. Their sequence has been stopped.</p><p>Log in to Nudge to view the reply and take next steps.</p>`,
      });
    } catch (err) {
      this.logger.error({
        msg: "Failed to send reply alert email — continuing",
        event: "reply_alert_failed",
        error: err instanceof Error ? err.message : String(err),
        businessId: run.businessId,
      });
    }
  }
}
