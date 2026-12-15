import { Inject, Injectable } from "@nestjs/common";
import type { PrismaClient } from "@nudge/database";
import { SEQUENCE_RUN_STATUSES } from "@nudge/shared";
import { PRISMA_CLIENT } from "../../../common/database/database.module";
import type {
  DeliveryProblemOutcome,
  RecordDeliveryProblemInput,
  ResendEventsDeliveryProblemRepository,
} from "../domain/resend-events-delivery-problem.repository";
import { TERMINAL_STATUSES } from "./resend-events-message.repository";

const LIVE_RUN_STATUSES = [SEQUENCE_RUN_STATUSES.ACTIVE, SEQUENCE_RUN_STATUSES.PAUSED];

@Injectable()
export class PrismaResendEventsDeliveryProblemRepository
  implements ResendEventsDeliveryProblemRepository
{
  constructor(
    @Inject(PRISMA_CLIENT) private readonly prisma: PrismaClient,
  ) {}

  async record(input: RecordDeliveryProblemInput): Promise<DeliveryProblemOutcome> {
    const { messageId, businessId, problem, customer, runId, runAction, reason } = input;

    return this.prisma.$transaction(async (tx) => {
      // The conditional transition decides whether this event is new. If it
      // is not (a retried batch), nothing below runs.
      const moved = await tx.message.updateMany({
        where: { id: messageId, businessId, status: { notIn: TERMINAL_STATUSES } },
        data: { status: problem },
      });
      if (moved.count === 0) return { transitioned: false, customerWide: false, runsAffected: 0 };

      let customerStopped = 0;
      if (customer) {
        // Raw SQL so the address compare can trim and lower-case both sides.
        customerStopped = await tx.$executeRaw`
          UPDATE sequence_runs r
          SET status = 'stopped', stopped_reason = ${reason}, completed_at = NOW(), updated_at = NOW()
          FROM invoices i
          JOIN customers c ON c.id = i.customer_id AND c.business_id = i.business_id
          WHERE r.invoice_id = i.id
            AND i.business_id = ${businessId}::uuid
            AND i.customer_id = ${customer.customerId}::uuid
            AND r.status IN ('active', 'paused')
            AND lower(trim(c.contact_email)) = lower(trim(${customer.contactEmail}))
        `;
      }

      // Always apply the message's own run too (a no-op when the customer-wide
      // stop already took it). This covers an invoice moved to another customer.
      let ownRunChanged = 0;
      if (runId) {
        // Live runs only: a run that already completed or stopped keeps its outcome.
        const result =
          runAction === "stop"
            ? await tx.sequenceRun.updateMany({
                where: { id: runId, status: { in: LIVE_RUN_STATUSES }, invoice: { businessId } },
                data: { status: "stopped", stoppedReason: reason, completedAt: new Date() },
              })
            : await tx.sequenceRun.updateMany({
                where: { id: runId, status: SEQUENCE_RUN_STATUSES.ACTIVE, invoice: { businessId } },
                data: { status: "paused", pausedReason: reason },
              });
        ownRunChanged = result.count;
      }

      return {
        transitioned: true,
        customerWide: customerStopped > 0,
        runsAffected: customerStopped + ownRunChanged,
      };
    });
  }
}
