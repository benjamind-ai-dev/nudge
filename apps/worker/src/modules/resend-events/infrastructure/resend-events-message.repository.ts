import { Inject, Injectable } from "@nestjs/common";
import type { PrismaClient } from "@nudge/database";
import { PRISMA_CLIENT } from "../../../common/database/database.module";
import type {
  MessageRecord,
  MessageStatus,
  ReplyTarget,
  ResendEventsMessageRepository,
  SentEmailMessage,
} from "../domain/resend-events-message.repository";

/** Statuses a message never leaves. Shared with the delivery-problem repository. */
export const TERMINAL_STATUSES: MessageStatus[] = ["bounced", "complained", "failed"];

@Injectable()
export class PrismaResendEventsMessageRepository
  implements ResendEventsMessageRepository
{
  constructor(
    @Inject(PRISMA_CLIENT) private readonly prisma: PrismaClient,
  ) {}

  async findByExternalId(externalMessageId: string): Promise<MessageRecord | null> {
    // Cross-tenant read: Resend events carry only the external ID, not businessId.
    // businessId is extracted from the returned record and used for all subsequent writes.
    const row = await this.prisma.message.findFirst({
      where: { externalMessageId },
      select: {
        id: true,
        businessId: true,
        sequenceRunId: true,
        status: true,
        isOwnerAlert: true,
        openedAt: true,
        clickedAt: true,
      },
    });

    if (!row) return null;

    return {
      ...row,
      status: row.status as MessageStatus,
    };
  }

  async updateStatus(id: string, businessId: string, status: MessageStatus): Promise<boolean> {
    const result = await this.prisma.message.updateMany({
      where: { id, businessId, status: { notIn: [...TERMINAL_STATUSES, status] } },
      data: { status },
    });

    if (result.count > 0) return true;

    const existing = await this.prisma.message.findFirst({
      where: { id, businessId },
      select: { id: true },
    });
    if (!existing) {
      throw new Error(
        `Message ${id} not found for business ${businessId}`,
      );
    }
    return false;
  }

  async updateOpenedAt(id: string, businessId: string, openedAt: Date): Promise<void> {
    // Intentional: only sets openedAt when null (first-write-wins).
    // A count of 0 means it was already set — not an error.
    await this.prisma.message.updateMany({
      where: { id, businessId, openedAt: null },
      data: { openedAt },
    });
  }

  async updateClickedAt(id: string, businessId: string, clickedAt: Date): Promise<void> {
    // Intentional: only sets clickedAt when null (first-write-wins).
    // A count of 0 means it was already set — not an error.
    await this.prisma.message.updateMany({
      where: { id, businessId, clickedAt: null },
      data: { clickedAt },
    });
  }

  async findReplyTarget(messageId: string): Promise<ReplyTarget | null> {
    // tenant-scope: inbound replies carry no businessId, only the message id from our HMAC-signed Reply-To tag (verified before this call); businessId comes from this row and scopes all writes after it.
    const row = await this.prisma.message.findFirst({
      where: { id: messageId, channel: "email" },
      select: {
        id: true,
        businessId: true,
        recipientEmail: true,
        customer: { select: { id: true, companyName: true } },
      },
    });
    if (!row) return null;

    return {
      messageId: row.id,
      businessId: row.businessId,
      customerId: row.customer.id,
      companyName: row.customer.companyName,
      recipientEmail: row.recipientEmail,
    };
  }

  async findLatestSentEmailForRun(runId: string): Promise<SentEmailMessage | null> {
    const row = await this.prisma.message.findFirst({
      where: {
        sequenceRunId: runId,
        channel: "email",
        sentAt: { not: null },
      },
      orderBy: { sentAt: "desc" },
      select: { id: true, businessId: true },
    });
    return row ?? null;
  }

  async markReplied(
    id: string,
    businessId: string,
    replyBody: string,
    repliedAt: Date,
  ): Promise<void> {
    await this.prisma.message.updateMany({
      where: { id, businessId },
      data: { replyBody, repliedAt },
    });
  }
}
