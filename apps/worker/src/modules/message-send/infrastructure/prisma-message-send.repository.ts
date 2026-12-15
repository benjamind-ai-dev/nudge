import { Inject, Injectable, Logger } from "@nestjs/common";
import { PrismaClient, Prisma, entitledBusinessWhere } from "@nudge/database";
import type { ConnectionStatus, ProviderName } from "@nudge/connections-domain";
import { PRISMA_CLIENT } from "../../../common/database/database.module";
import {
  isValidChannel,
  type MessageSendRepository,
  type RunReadyToSend,
  type NextStep,
  type CreateMessageData,
  type UpdateMessageStatusData,
  type MessageChannel,
  type MessageAttachmentRecord,
  type RunStatus,
} from "../domain/message-send.repository";

const RUN_SELECT = {
  id: true,
  status: true,
  firstStepSubject: true,
  firstStepBody: true,
  firstStepIncludePaymentLink: true,
  firstStepSkip: true,
  invoice: {
    select: {
      id: true,
      invoiceNumber: true,
      provider: true,
      externalId: true,
      amountCents: true,
      balanceDueCents: true,
      dueDate: true,
      paymentLinkUrl: true,
      customer: {
        select: {
          id: true,
          companyName: true,
          contactName: true,
          contactEmail: true,
          contactPhone: true,
        },
      },
      business: {
        select: {
          id: true,
          name: true,
          senderName: true,
          senderEmail: true,
          emailSignature: true,
          timezone: true,
          connections: { select: { id: true, provider: true } },
        },
      },
    },
  },
  sequence: {
    select: {
      id: true,
    },
  },
  currentStep: {
    select: {
      id: true,
      stepOrder: true,
      channel: true,
      subjectTemplate: true,
      bodyTemplate: true,
      smsBodyTemplate: true,
      isOwnerAlert: true,
      includePaymentLink: true,
      attachInvoicePdf: true,
      delayDays: true,
      template: {
        select: {
          subject: true,
          body: true,
          signature: true,
          smsBody: true,
        },
      },
    },
  },
} satisfies Prisma.SequenceRunSelect;

const INVOICE_PROVIDERS = ["quickbooks", "xero"] as const satisfies readonly ProviderName[];

/**
 * Invoice filter for "we may email about this invoice right now":
 * - the business is not deleted and its account is paid, and
 * - the connection for the invoice's own provider is `connected`, and
 * - that connection has finished a sync since it was (re)connected.
 *
 * When tokens expire or access is revoked, sync stops, so the invoice may
 * already be paid without us knowing. Runs are held (left active, not sent)
 * until the business reconnects and a sync has caught up. An invoice from any
 * other provider is held.
 */
function sendableInvoiceWhere(): Prisma.InvoiceWhereInput {
  return {
    business: entitledBusinessWhere(),
    OR: INVOICE_PROVIDERS.map((provider) => ({
      provider,
      business: {
        connections: {
          some: {
            provider,
            status: "connected" satisfies ConnectionStatus,
            lastSyncedAt: { not: null },
          },
        },
      },
    })),
  };
}

type RunRow = Prisma.SequenceRunGetPayload<{ select: typeof RUN_SELECT }>;
type StepRow = NonNullable<RunRow["currentStep"]>;

function toRunReadyToSend(run: RunRow, step: StepRow, channel: MessageChannel): RunReadyToSend {
  const { invoice } = run;
  return {
    runId: run.id,
    runStatus: run.status as RunStatus,
    invoiceId: invoice.id,
    invoiceNumber: invoice.invoiceNumber,
    invoiceProvider: invoice.provider,
    invoiceExternalId: invoice.externalId,
    connectionId:
      invoice.business.connections.find((c) => c.provider === invoice.provider)?.id ?? null,
    amountCents: invoice.amountCents,
    balanceDueCents: invoice.balanceDueCents,
    dueDate: invoice.dueDate,
    paymentLinkUrl: invoice.paymentLinkUrl,
    customerId: invoice.customer.id,
    customerCompanyName: invoice.customer.companyName,
    customerContactName: invoice.customer.contactName,
    customerContactEmail: invoice.customer.contactEmail,
    customerContactPhone: invoice.customer.contactPhone,
    businessId: invoice.business.id,
    businessName: invoice.business.name,
    businessSenderName: invoice.business.senderName,
    businessSenderEmail: invoice.business.senderEmail,
    businessEmailSignature: invoice.business.emailSignature,
    businessTimezone: invoice.business.timezone,
    sequenceId: run.sequence.id,
    stepId: step.id,
    stepOrder: step.stepOrder,
    stepChannel: channel,
    stepSubjectTemplate: step.subjectTemplate,
    stepBodyTemplate: step.bodyTemplate,
    stepSmsBodyTemplate: step.smsBodyTemplate,
    stepIsOwnerAlert: step.isOwnerAlert,
    stepIncludePaymentLink: step.includePaymentLink,
    stepAttachInvoicePdf: step.attachInvoicePdf,
    stepTemplateSubject: step.template?.subject ?? null,
    stepTemplateBody: step.template?.body ?? null,
    stepTemplateSignature: step.template?.signature ?? null,
    stepTemplateSms: step.template?.smsBody ?? null,
    firstStepSubject: run.firstStepSubject,
    firstStepBody: run.firstStepBody,
    firstStepIncludePaymentLink: run.firstStepIncludePaymentLink,
    firstStepSkip: run.firstStepSkip,
  };
}

function attachmentColumns(attachment: MessageAttachmentRecord | null) {
  return {
    attachmentStatus: attachment?.status ?? null,
    attachmentReason: attachment?.reason ?? null,
    attachmentBytes: attachment?.bytes ?? null,
    attachmentFetchMs: attachment?.fetchMs ?? null,
  };
}

@Injectable()
export class PrismaMessageSendRepository implements MessageSendRepository {
  private readonly logger = new Logger(PrismaMessageSendRepository.name);

  constructor(
    @Inject(PRISMA_CLIENT) private readonly prisma: PrismaClient,
  ) {}

  /**
   * Fetches runs ready to send across ALL tenants.
   *
   * This cross-tenant scan is intentional for the background tick job—individual
   * send jobs then scope by businessId via findRunById, advanceRunToNextStep,
   * and completeRun to ensure tenant isolation on mutations.
   *
   * The 500-row limit caps memory usage per tick. At 1-minute tick intervals,
   * this handles up to 30k runs/hour which exceeds expected volume.
   */
  async findRunsReadyToSend(limit = 500): Promise<RunReadyToSend[]> {
    const now = new Date();

    const runs = await this.prisma.sequenceRun.findMany({
      where: {
        status: "active",
        nextSendAt: { lte: now },
        currentStepId: { not: null },
        // Never send for a deleted business, an unpaid account, or while the
        // invoice's QuickBooks/Xero connection is down.
        invoice: sendableInvoiceWhere(),
      },
      orderBy: { nextSendAt: "asc" },
      take: limit,
      select: RUN_SELECT,
    });

    const ready: RunReadyToSend[] = [];
    for (const run of runs) {
      if (!run.currentStep) {
        this.logger.error({
          msg: "Run has no current step despite query filter",
          event: "run_missing_current_step",
          runId: run.id,
        });
        continue;
      }
      const channel = run.currentStep.channel;
      if (!isValidChannel(channel)) {
        this.logger.error({
          msg: "Invalid channel in sequence step",
          event: "invalid_channel",
          runId: run.id,
          stepId: run.currentStep.id,
          channel,
        });
        continue;
      }
      ready.push(toRunReadyToSend(run, run.currentStep, channel));
    }
    return ready;
  }

  async findRunById(id: string, businessId: string): Promise<RunReadyToSend | null> {
    const run = await this.prisma.sequenceRun.findFirst({
      where: {
        id,
        // Re-check at send time: the run may have been enqueued before the
        // account lapsed, the business was deleted, or the connection dropped.
        invoice: { businessId, ...sendableInvoiceWhere() },
      },
      select: RUN_SELECT,
    });

    if (!run || !run.currentStep) {
      return null;
    }

    const channel = run.currentStep.channel;
    if (!isValidChannel(channel)) {
      this.logger.error({
        msg: "Invalid channel in sequence step",
        event: "invalid_channel",
        runId: run.id,
        stepId: run.currentStep.id,
        channel,
      });
      return null;
    }

    return toRunReadyToSend(run, run.currentStep, channel);
  }

  async runHasSentMessages(runId: string, businessId: string): Promise<boolean> {
    const count = await this.prisma.message.count({
      where: {
        sequenceRunId: runId,
        businessId,
      },
    });
    return count > 0;
  }

  async findNextStep(sequenceId: string, businessId: string, currentStepOrder: number): Promise<NextStep | null> {
    const step = await this.prisma.sequenceStep.findFirst({
      where: {
        sequenceId,
        sequence: { businessId },
        stepOrder: { gt: currentStepOrder },
      },
      orderBy: { stepOrder: "asc" },
      select: {
        id: true,
        stepOrder: true,
        delayDays: true,
      },
    });

    return step;
  }

  async messageExistsForRunStep(runId: string, stepId: string, channel: string, businessId: string): Promise<boolean> {
    // Check for ANY message for this run/step/channel, not just 'sent'.
    // A 'queued' message means a previous attempt created the record and likely
    // sent the email (we can't tell if Resend received it), so we treat it as
    // "already processed" to prevent duplicate sends and break the retry loop.
    const count = await this.prisma.message.count({
      where: {
        sequenceRunId: runId,
        sequenceStepId: stepId,
        channel,
        businessId,
      },
    });

    return count > 0;
  }

  async createMessage(data: CreateMessageData): Promise<{ created: boolean }> {
    try {
      await this.prisma.message.create({
        data: {
          id: data.id,
          sequenceRunId: data.sequenceRunId,
          sequenceStepId: data.sequenceStepId,
          invoiceId: data.invoiceId,
          customerId: data.customerId,
          businessId: data.businessId,
          channel: data.channel,
          recipientEmail: data.recipientEmail,
          isOwnerAlert: data.isOwnerAlert ?? false,
          recipientPhone: data.recipientPhone,
          subject: data.subject,
          body: data.body,
          status: data.status,
          externalMessageId: data.externalMessageId,
          sentAt: data.sentAt,
          ...attachmentColumns(data.attachment),
        },
      });
      return { created: true };
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      ) {
        // A record already exists for this run/step/channel.
        // Always skip to prevent duplicate sends. A "queued" message could mean
        // the email was already sent but the status update failed - we can't
        // tell, so we err on the side of NOT sending duplicates.
        this.logger.warn({
          msg: "Message already exists for run/step/channel, skipping to prevent duplicate send",
          event: "message_duplicate_skipped",
          sequenceRunId: data.sequenceRunId,
          sequenceStepId: data.sequenceStepId,
          channel: data.channel,
        });
        return { created: false };
      }
      throw error;
    }
  }

  async updateMessageStatus(data: UpdateMessageStatusData): Promise<void> {
    await this.prisma.message.updateMany({
      where: {
        id: data.id,
        businessId: data.businessId,
      },
      data: {
        status: data.status,
        externalMessageId: data.externalMessageId,
        sentAt: data.sentAt,
        ...(data.attachment && attachmentColumns(data.attachment)),
      },
    });
  }

  async advanceRunToNextStep(
    runId: string,
    businessId: string,
    nextStepId: string,
    nextSendAt: Date,
  ): Promise<void> {
    await this.prisma.sequenceRun.updateMany({
      where: {
        id: runId,
        invoice: { businessId },
      },
      data: {
        currentStepId: nextStepId,
        nextSendAt,
      },
    });
  }

  async completeRun(runId: string, businessId: string): Promise<void> {
    await this.prisma.sequenceRun.updateMany({
      where: {
        id: runId,
        invoice: { businessId },
      },
      data: {
        status: "completed",
        completedAt: new Date(),
        currentStepId: null,
        nextSendAt: null,
      },
    });
  }
}
