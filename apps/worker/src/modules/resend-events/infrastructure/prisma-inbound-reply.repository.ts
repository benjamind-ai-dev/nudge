import { Inject, Injectable } from "@nestjs/common";
import type { PrismaClient } from "@nudge/database";
import { PRISMA_CLIENT } from "../../../common/database/database.module";
import type {
  CommitInboundReplyInput,
  InboundReplyRecord,
  InboundReplyRepository,
} from "../domain/inbound-reply.repository";

const UNIQUE_VIOLATION = "P2002";
const ALERT_CLAIM_TTL_MS = 10 * 60 * 1000;

@Injectable()
export class PrismaInboundReplyRepository implements InboundReplyRepository {
  constructor(@Inject(PRISMA_CLIENT) private readonly prisma: PrismaClient) {}

  async findByEmailId(emailId: string): Promise<InboundReplyRecord[]> {
    // tenant-scope: the inbound webhook carries no businessId; rows are keyed by the Resend email id and carry the businessId they were written for.
    return this.prisma.inboundReply.findMany({
      where: { emailId },
      select: { businessId: true, companyName: true, sequenceStopped: true, alertSentAt: true },
    });
  }

  async commit(input: CommitInboundReplyInput): Promise<"committed" | "duplicate"> {
    try {
      await this.prisma.$transaction(async (tx) => {
        for (const entry of input.entries) {
          const stopped = await tx.sequenceRun.updateMany({
            where: {
              id: { in: entry.runIds },
              status: "active",
              invoice: { businessId: entry.businessId },
            },
            data: { status: "stopped", stoppedReason: input.stoppedReason },
          });
          // Throws on a duplicate email id, rolling back everything above.
          await tx.inboundReply.create({
            data: {
              emailId: input.emailId,
              businessId: entry.businessId,
              companyName: entry.companyName,
              sequenceStopped: stopped.count > 0,
              replyBody: input.replyBody,
            },
          });
          await tx.message.updateMany({
            where: { id: { in: entry.messageIds }, businessId: entry.businessId },
            data: { replyBody: input.replyBody, repliedAt: input.repliedAt },
          });
        }
      });
      return "committed";
    } catch (err) {
      // The whole transaction rolled back, so the winner's claim is complete.
      if ((err as { code?: string }).code === UNIQUE_VIOLATION) return "duplicate";
      throw err;
    }
  }

  async claimAlert(emailId: string, businessId: string): Promise<boolean> {
    const now = new Date();
    const result = await this.prisma.inboundReply.updateMany({
      where: {
        emailId,
        businessId,
        alertSentAt: null,
        OR: [{ alertClaimedAt: null }, { alertClaimedAt: { lt: new Date(now.getTime() - ALERT_CLAIM_TTL_MS) } }],
      },
      data: { alertClaimedAt: now },
    });
    return result.count === 1;
  }

  async releaseAlert(emailId: string, businessId: string): Promise<void> {
    await this.prisma.inboundReply.updateMany({
      where: { emailId, businessId, alertSentAt: null },
      data: { alertClaimedAt: null },
    });
  }

  async markAlertSent(emailId: string, businessId: string): Promise<void> {
    await this.prisma.inboundReply.updateMany({
      where: { emailId, businessId, alertSentAt: null },
      data: { alertSentAt: new Date() },
    });
  }
}
