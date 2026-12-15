import { Inject, Injectable } from "@nestjs/common";
import type { PrismaClient } from "@nudge/database";
import { PRISMA_CLIENT } from "../../../common/database/database.module";
import type {
  MessageAlertContext,
  ResendEventsAlertContextRepository,
} from "../domain/resend-events-alert-context.repository";

@Injectable()
export class PrismaResendEventsAlertContextRepository
  implements ResendEventsAlertContextRepository
{
  constructor(
    @Inject(PRISMA_CLIENT) private readonly prisma: PrismaClient,
  ) {}

  async findForMessage(
    messageId: string,
    businessId: string,
  ): Promise<MessageAlertContext | null> {
    const row = await this.prisma.message.findFirst({
      where: { id: messageId, businessId },
      select: {
        recipientEmail: true,
        customerId: true,
        invoice: { select: { invoiceNumber: true, balanceDueCents: true } },
        customer: { select: { companyName: true, contactName: true, contactEmail: true } },
        sequenceStep: { select: { isOwnerAlert: true } },
      },
    });

    if (!row) return null;

    return {
      customerId: row.customerId,
      customerName:
        row.customer.companyName || row.customer.contactName || "Your customer",
      invoiceNumber: row.invoice.invoiceNumber,
      amountDueCents: row.invoice.balanceDueCents,
      recipientEmail: row.recipientEmail,
      customerContactEmail: row.customer.contactEmail,
      isOwnerAlert: row.sequenceStep?.isOwnerAlert ?? false,
    };
  }
}
