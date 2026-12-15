import { OnWorkerEvent, Processor, WorkerHost } from "@nestjs/bullmq";
import { Inject, Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { Env } from "../../common/config/env.schema";
import {
  bareAddress,
  extractReplyMessageId,
  recipientList,
} from "../../common/email/reply-address";
import type { Job } from "bullmq";
import { QUEUE_NAMES, type ResendEventsJobData } from "@nudge/shared";
import { HandleEmailDeliveredUseCase } from "./application/handle-email-delivered.use-case";
import { HandleEmailOpenedUseCase } from "./application/handle-email-opened.use-case";
import { HandleEmailClickedUseCase } from "./application/handle-email-clicked.use-case";
import { HandleEmailBouncedUseCase } from "./application/handle-email-bounced.use-case";
import { HandleEmailComplainedUseCase } from "./application/handle-email-complained.use-case";
import { HandleEmailFailedUseCase } from "./application/handle-email-failed.use-case";
import { HandleEmailReceivedUseCase } from "./application/handle-email-received.use-case";

import {
  RECEIVED_EMAIL_FETCHER,
  type ReceivedEmailFetcher,
} from "./domain/received-email.fetcher";
import { EMPTY_REPLY_PLACEHOLDER, resolveReplyBody } from "./application/reply-body";

interface ResendEvent {
  type: string;
  created_at: string;
  data: {
    email_id?: string;
    from?: string;
    /** Resend sends arrays; tolerate bare or comma-joined strings. */
    to?: string[] | string;
    cc?: string[] | string;
    bcc?: string[] | string;
  };
}

@Processor(QUEUE_NAMES.RESEND_EVENTS, { concurrency: 1 })
@Injectable()
export class ResendEventsProcessor extends WorkerHost {
  private readonly logger = new Logger(ResendEventsProcessor.name);

  constructor(
    private readonly handleDelivered: HandleEmailDeliveredUseCase,
    private readonly handleOpened: HandleEmailOpenedUseCase,
    private readonly handleClicked: HandleEmailClickedUseCase,
    private readonly handleBounced: HandleEmailBouncedUseCase,
    private readonly handleComplained: HandleEmailComplainedUseCase,
    private readonly handleFailed: HandleEmailFailedUseCase,
    private readonly handleReceived: HandleEmailReceivedUseCase,
    private readonly config: ConfigService<Env, true>,
    @Inject(RECEIVED_EMAIL_FETCHER)
    private readonly receivedEmails: ReceivedEmailFetcher,
  ) {
    super();
  }

  async process(job: Job<ResendEventsJobData>): Promise<void> {
    const events = job.data.payload as ResendEvent[];

    this.logger.log({
      msg: "Processing Resend events batch",
      event: "resend_events_processing",
      count: events.length,
    });

    for (const rawEvent of events) {
      if (rawEvent?.type === "email.received") {
        await this.dispatchEvent(rawEvent, "");
        continue;
      }

      const emailId = rawEvent?.data?.email_id;

      if (!emailId) {
        this.logger.warn({
          msg: "Resend event missing data.email_id — skipping",
          type: rawEvent?.type,
        });
        continue;
      }

      await this.dispatchEvent(rawEvent, emailId);
    }

    this.logger.log({
      msg: "Resend events batch processed",
      event: "resend_events_processed",
      count: events.length,
    });
  }

  @OnWorkerEvent("failed")
  onFailed(job: Job<ResendEventsJobData>, error: Error): void {
    if (job.attemptsMade < (job.opts.attempts ?? 1)) return;
    // Final attempt failed: a reply's owner alert (or its recording) is lost unless someone looks.
    const events = Array.isArray(job.data?.payload) ? (job.data.payload as ResendEvent[]) : [];
    for (const event of events) {
      if (event?.type !== "email.received") continue;
      this.logger.error({
        msg: "Giving up on inbound reply after all retries",
        event: "reply_alert_gave_up",
        emailId: event.data?.email_id,
        error: error.message,
      });
    }
  }

  private async dispatchEvent(event: ResendEvent, emailId: string): Promise<void> {
    switch (event.type) {
      case "email.delivered":
        await this.handleDelivered.execute({ externalMessageId: emailId });
        break;

      case "email.opened":
        await this.handleOpened.execute({
          externalMessageId: emailId,
          openedAt: new Date(event.created_at),
        });
        break;

      case "email.clicked":
        await this.handleClicked.execute({
          externalMessageId: emailId,
          clickedAt: new Date(event.created_at),
        });
        break;

      case "email.bounced":
        await this.handleBounced.execute({ externalMessageId: emailId });
        break;

      case "email.complained":
        await this.handleComplained.execute({ externalMessageId: emailId });
        break;

      case "email.failed":
        await this.handleFailed.execute({ externalMessageId: emailId });
        break;

      case "email.received": {
        const from = event.data.from;
        if (!from) {
          this.logger.warn({ msg: "email.received missing data.from — skipping" });
          break;
        }
        const senderEmail = bareAddress(from);
        const receivedEmailId = event.data.email_id;
        if (!receivedEmailId) {
          this.logger.warn({ msg: "email.received missing data.email_id — skipping" });
          break;
        }
        // The webhook has no body; a fetch failure throws so BullMQ retries.
        const content = await this.receivedEmails.fetch(receivedEmailId);
        const replyBody = resolveReplyBody(content);
        if (replyBody === EMPTY_REPLY_PLACEHOLDER) {
          this.logger.warn({
            msg: "Received email has no body text — processing reply with placeholder",
            event: "email_received_empty_body",
            emailId: receivedEmailId,
          });
        }
        // Reply-all can move our tagged address into Cc.
        const recipients = recipientList(event.data.to, event.data.cc, event.data.bcc);
        const replyToMessageId = extractReplyMessageId(
          recipients,
          this.config.get("RESEND_INBOUND_ADDRESS", { infer: true }),
          this.config.get("ENCRYPTION_KEY", { infer: true }),
        );
        await this.handleReceived.execute({
          emailId: receivedEmailId,
          fromEmail: senderEmail,
          replyBody,
          replyToMessageId,
        });
        break;
      }

      default:
        this.logger.warn({
          msg: "Unhandled Resend event type — skipping",
          event: "resend_event_unhandled",
          type: event.type,
          emailId,
        });
    }
  }
}
