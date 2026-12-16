import { Inject, Injectable } from "@nestjs/common";
import { sendableInvoiceWhere, type Prisma, type PrismaClient } from "@nudge/database";
import { SEQUENCE_RUN_STATUSES } from "@nudge/shared";
import { PRISMA_CLIENT } from "../../../common/database/database.module";
import type { ComingUp, ComingUpItem } from "../domain/coming-up-item.entity";
import type { ComingUpRepository } from "../domain/coming-up.repository";

const FALLBACK_TIMEZONE = "UTC";

/**
 * How far back a due send still counts as "sending now". The worker ticks every
 * minute, so anything older is stuck (e.g. no recipient address), not coming
 * up, and would otherwise crowd real emails off the list.
 */
const DUE_GRACE_MS = 15 * 60 * 1000;

/** Coming up lists emails; SMS-only steps are left out. */
const EMAIL_CHANNELS = ["email", "email_and_sms"];

const RUN_SELECT = {
  id: true,
  nextSendAt: true,
  invoice: {
    select: {
      id: true,
      invoiceNumber: true,
      customer: { select: { companyName: true } },
    },
  },
  currentStep: {
    select: {
      id: true,
      stepOrder: true,
      isOwnerAlert: true,
      template: { select: { name: true } },
      // The follow-up's customer emails in order, to number a reminder by its place
      // among them (owner alerts and SMS-only steps don't count).
      sequence: {
        select: {
          steps: {
            where: { isOwnerAlert: false, channel: { in: EMAIL_CHANNELS } },
            orderBy: [{ stepOrder: "asc" }, { id: "asc" }],
            select: { id: true },
          },
        },
      },
    },
  },
} satisfies Prisma.SequenceRunSelect;

type RunRow = Prisma.SequenceRunGetPayload<{ select: typeof RUN_SELECT }>;

@Injectable()
export class PrismaComingUpRepository implements ComingUpRepository {
  constructor(@Inject(PRISMA_CLIENT) private readonly prisma: PrismaClient) {}

  async list(businessId: string, until: Date, limit: number): Promise<ComingUp> {
    const now = new Date();
    const [business, runs] = await Promise.all([
      this.prisma.business.findFirst({
        where: { id: businessId },
        select: { timezone: true },
      }),
      this.prisma.sequenceRun.findMany({
        where: {
          // The worker's send rule (message-send findRunsReadyToSend: active,
          // has a step, sendable invoice), limited to this business, the
          // window, and steps that send an email.
          status: SEQUENCE_RUN_STATUSES.ACTIVE,
          nextSendAt: { gte: new Date(now.getTime() - DUE_GRACE_MS), lte: until },
          currentStep: { channel: { in: EMAIL_CHANNELS } },
          invoice: { businessId, ...sendableInvoiceWhere() },
          // The worker skips the first email of a run started with "Send by
          // email" unchecked (firstStepSkip, no message sent yet), so that email
          // is left out. Once the worker has skipped it, the run is on step 2
          // with firstStepSkip cleared, and step 2 shows like any other.
          // Spelled out because firstStepSkip is usually NULL, and SQL's
          // NOT (NULL AND ...) would drop those runs too.
          OR: [
            { firstStepSkip: null },
            { firstStepSkip: false },
            { messages: { some: {} } },
          ],
        },
        // id breaks ties so the same rows come back on every load.
        orderBy: [{ nextSendAt: "asc" }, { id: "asc" }],
        take: limit,
        select: RUN_SELECT,
      }),
    ]);

    return {
      timezone: business?.timezone ?? FALLBACK_TIMEZONE,
      items: runs.flatMap((run) => toDomain(run, now) ?? []),
    };
  }
}

/** A readable name for a step with no saved email: "Reminder 2" is the 2nd customer email. */
function fallbackName(step: NonNullable<RunRow["currentStep"]>): string {
  if (step.isOwnerAlert) return "Alert to you";
  const place = step.sequence.steps.findIndex((s) => s.id === step.id);
  // Listed steps are customer emails, so they are always found; keep a safe name if not.
  return place >= 0 ? `Reminder ${place + 1}` : `Reminder ${step.stepOrder}`;
}

function toDomain(run: RunRow, now: Date): ComingUpItem | null {
  // Both are guaranteed by the where clause; skip defensively.
  if (!run.currentStep || !run.nextSendAt) return null;
  // A send that came due in the last few minutes (DUE_GRACE_MS) goes out on
  // the worker's next tick, so it is shown as now, not in the past.
  const sendAt = run.nextSendAt < now ? now : run.nextSendAt;
  return {
    runId: run.id,
    invoiceId: run.invoice.id,
    invoiceNumber: run.invoice.invoiceNumber,
    customerName: run.invoice.customer.companyName,
    emailName: run.currentStep.template?.name ?? fallbackName(run.currentStep),
    isOwnerAlert: run.currentStep.isOwnerAlert,
    sendAt: sendAt.toISOString(),
  };
}
