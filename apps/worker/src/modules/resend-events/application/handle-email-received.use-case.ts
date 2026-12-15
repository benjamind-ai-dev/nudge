import { Inject, Injectable, Logger } from "@nestjs/common";
import { STOPPED_REASONS } from "@nudge/shared";
import {
  type ResendEventsCustomerRepository,
  RESEND_EVENTS_CUSTOMER_REPOSITORY,
} from "../domain/resend-events-customer.repository";
import {
  type ResendEventsBusinessRepository,
  RESEND_EVENTS_BUSINESS_REPOSITORY,
} from "../domain/resend-events-business.repository";
import {
  type ResendEventsMessageRepository,
  RESEND_EVENTS_MESSAGE_REPOSITORY,
} from "../domain/resend-events-message.repository";
import {
  type InboundReplyEntry,
  type InboundReplyRepository,
  INBOUND_REPLY_REPOSITORY,
} from "../domain/inbound-reply.repository";
import {
  type EmailService,
  EMAIL_SERVICE,
} from "../../message-send/domain/email.service";

const ALERTS_FROM = "Nudge <alerts@paynudge.net>";

export interface HandleEmailReceivedInput {
  /** Resend's id for the inbound email; the identity used to dedupe deliveries. */
  emailId: string;
  fromEmail: string;
  replyBody: string;
  /** Message id from our signed Reply-To tag (`replies+<id>.<sig>@...`), or null. */
  replyToMessageId: string | null;
}

interface PendingAlert {
  businessId: string;
  companyName: string;
  sequenceStopped: boolean;
}

/** Another delivery is sending this alert; thrown so BullMQ retries and rechecks. */
export class ReplyAlertClaimBusyError extends Error {
  constructor(emailId: string) {
    super(`Reply alert for inbound email ${emailId} is held by another delivery`);
    this.name = "ReplyAlertClaimBusyError";
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

@Injectable()
export class HandleEmailReceivedUseCase {
  private readonly logger = new Logger(HandleEmailReceivedUseCase.name);

  constructor(
    @Inject(RESEND_EVENTS_CUSTOMER_REPOSITORY)
    private readonly customerRepo: ResendEventsCustomerRepository,
    @Inject(RESEND_EVENTS_BUSINESS_REPOSITORY)
    private readonly businessRepo: ResendEventsBusinessRepository,
    @Inject(RESEND_EVENTS_MESSAGE_REPOSITORY)
    private readonly messageRepo: ResendEventsMessageRepository,
    @Inject(INBOUND_REPLY_REPOSITORY)
    private readonly inboundRepo: InboundReplyRepository,
    @Inject(EMAIL_SERVICE)
    private readonly emailService: EmailService,
  ) {}

  /**
   * A reply is identified by its inbound email id, so a redelivery or retry is
   * recognised while a genuinely new reply with the same words is not.
   * Record + stop happen atomically with the claim; the owner alert follows
   * and is tracked separately so a retry re-sends only a missing alert.
   */
  async execute(input: HandleEmailReceivedInput): Promise<void> {
    const existing = await this.inboundRepo.findByEmailId(input.emailId);
    if (existing.length > 0) {
      this.logger.log({
        msg: "Reply already recorded — only sending any missing owner alert",
        event: "reply_duplicate",
      });
      await this.sendAlerts(
        input,
        existing.filter((row) => row.alertSentAt === null),
      );
      return;
    }

    let matchedBy = "reply_tag";
    let entries = input.replyToMessageId
      ? await this.planTaggedReply(input, input.replyToMessageId)
      : null;
    if (!entries) {
      matchedBy = "sender_address";
      entries = await this.planUntaggedReply(input);
    }

    if (entries.length === 0) {
      this.logger.warn({
        msg: "No business ever emailed this reply sender — skipping",
        event: "reply_no_match",
      });
      return;
    }

    const outcome = await this.inboundRepo.commit({
      emailId: input.emailId,
      replyBody: input.replyBody,
      repliedAt: new Date(),
      stoppedReason: STOPPED_REASONS.CLIENT_REPLIED,
      entries,
    });
    if (outcome === "duplicate") {
      // A concurrent delivery won the claim and sends the alert.
      this.logger.log({
        msg: "Reply claimed by a concurrent delivery — skipping",
        event: "reply_duplicate",
      });
      return;
    }

    this.logger.log({
      msg: "Sequence runs stopped due to customer reply",
      event: "client_replied",
      matchedBy,
      stoppedCount: entries.reduce((total, entry) => total + entry.runIds.length, 0),
    });

    // Read back so the alert wording uses what the transaction really did.
    const rows = await this.inboundRepo.findByEmailId(input.emailId);
    await this.sendAlerts(
      input,
      rows.filter((row) => row.alertSentAt === null),
    );
  }

  /**
   * The reply names the exact email it answers. Record it on that email, and
   * stop every active run for that customer in that business only: a client
   * who replied should not keep getting reminders on their other invoices,
   * and other businesses that bill the same client are untouched.
   * Returns null when the tag is unknown, so the caller falls back.
   */
  private async planTaggedReply(
    input: HandleEmailReceivedInput,
    messageId: string,
  ): Promise<InboundReplyEntry[] | null> {
    const target = await this.messageRepo.findReplyTarget(messageId);
    if (!target) {
      this.logger.warn({
        msg: "Reply tag names an unknown message — falling back to sender match",
        event: "reply_tag_unknown",
        messageId,
      });
      return null;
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

    const runs = await this.customerRepo.findActiveRunsForCustomer(
      target.businessId,
      target.customerId,
    );

    // Even with nothing active (already stopped, paused or completed) the
    // reply is recorded and the owner alerted: they need to know the client wrote back.
    return [
      {
        businessId: target.businessId,
        companyName: target.companyName,
        messageIds: [target.messageId],
        runIds: runs.map((run) => run.runId),
      },
    ];
  }

  /**
   * No usable tag (emails sent before tagging): match by sender address, but
   * only within ONE business, so a reply is never written into another
   * business's data. When businesses have active runs for this sender, it is
   * the most recent sender among them, or, if none of them emailed this
   * address, the one whose active run started last (never another business).
   * With no active runs anywhere, the most recent sender overall: the reply is
   * recorded and the owner alerted, but no message is overwritten. Null from
   * the repository means nobody ever emailed them.
   */
  private async planUntaggedReply(input: HandleEmailReceivedInput): Promise<InboundReplyEntry[]> {
    const activeRuns = await this.customerRepo.findActiveRunsByContactEmail(input.fromEmail);

    if (activeRuns.length === 0) {
      const sender = await this.customerRepo.findLatestSenderForRecipient(input.fromEmail);
      if (!sender) return [];
      return [{ businessId: sender.businessId, companyName: sender.companyName, messageIds: [], runIds: [] }];
    }

    const candidates = [...new Set(activeRuns.map((run) => run.businessId))];
    const sender = await this.customerRepo.findLatestSenderForRecipient(input.fromEmail, candidates);
    const businessId =
      sender?.businessId ??
      activeRuns.reduce((latest, run) => (run.startedAt > latest.startedAt ? run : latest)).businessId;
    const runs = activeRuns.filter((run) => run.businessId === businessId);

    const entry: InboundReplyEntry = {
      businessId,
      companyName: runs[0].companyName,
      messageIds: [],
      runIds: runs.map((run) => run.runId),
    };
    for (const run of runs) {
      // The run's latest sent email is the best guess at what they replied to.
      // A run with no sent email is still stopped; there is just nothing to attach the reply to.
      const sentMessage = await this.messageRepo.findLatestSentEmailForRun(run.runId);
      if (sentMessage) entry.messageIds.push(sentMessage.id);
    }
    return [entry];
  }

  /**
   * Sends each owner alert and marks it sent. A failed send is left unmarked
   * and rethrown after the rest were tried, so BullMQ retries and only the
   * missing alerts go out.
   */
  private async sendAlerts(input: HandleEmailReceivedInput, alerts: PendingAlert[]): Promise<void> {
    let failed = false;
    let busy = false;
    for (const alert of alerts) {
      // Only one delivery may send; if another holds a fresh claim, retry
      // later: it is either sent by then or the claim has expired.
      if (!(await this.inboundRepo.claimAlert(input.emailId, alert.businessId))) {
        this.logger.log({
          msg: "Reply alert held by another delivery — will recheck on retry",
          event: "reply_alert_claim_busy",
          businessId: alert.businessId,
        });
        busy = true;
        continue;
      }
      let sent = false;
      try {
        sent = await this.sendAlert(input, alert);
      } finally {
        // A failed attempt hands the claim back so the next retry really tries again.
        if (!sent) await this.releaseClaim(input.emailId, alert.businessId);
      }
      if (sent) {
        try {
          await this.inboundRepo.markAlertSent(input.emailId, alert.businessId);
        } catch (err) {
          // The alert went out; a failed mark only risks one duplicate on retry.
          this.logger.error({
            msg: "Failed to mark reply alert as sent — continuing",
            event: "reply_alert_mark_failed",
            error: err instanceof Error ? err.message : String(err),
            businessId: alert.businessId,
          });
        }
      } else {
        failed = true;
      }
    }
    if (failed) throw new Error("Failed to send reply alert email");
    if (busy) throw new ReplyAlertClaimBusyError(input.emailId);
  }

  private async releaseClaim(emailId: string, businessId: string): Promise<void> {
    try {
      await this.inboundRepo.releaseAlert(emailId, businessId);
    } catch (err) {
      // Worst case the claim expires on its own after 10 minutes.
      this.logger.error({
        msg: "Failed to release reply alert claim — it will expire on its own",
        event: "reply_alert_release_failed",
        error: err instanceof Error ? err.message : String(err),
        businessId,
      });
    }
  }

  /** True when nothing is left to send (sent, or the business has no owner to tell). */
  private async sendAlert(input: HandleEmailReceivedInput, alert: PendingAlert): Promise<boolean> {
    const business = await this.businessRepo.findWithOwner(alert.businessId);
    if (!business) return true;

    const company = escapeHtml(alert.companyName);
    const from = escapeHtml(input.fromEmail);
    try {
      await this.emailService.send({
        from: ALERTS_FROM,
        to: business.ownerEmail,
        subject: `${alert.companyName} replied to your follow-up`,
        html: `<p><strong>${company}</strong> replied to your follow-up email from <strong>${from}</strong>.${alert.sequenceStopped ? " Their sequence has been stopped." : ""}</p><p>Log in to Nudge to view the reply and take next steps.</p>`,
      });
      return true;
    } catch (err) {
      this.logger.error({
        msg: "Failed to send reply alert email — will retry",
        event: "reply_alert_failed",
        error: err instanceof Error ? err.message : String(err),
        businessId: alert.businessId,
      });
      return false;
    }
  }
}
