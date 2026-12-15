import { Inject, Injectable, Logger } from "@nestjs/common";
import { firstSendAt, resolveFollowUpSequenceId } from "@nudge/shared";
import {
  START_FOLLOW_UP_REPOSITORY,
  type StartFollowUpRepository,
} from "../domain/start-follow-up.repository";
import {
  InvoiceNotFoundError,
  InvoiceNotChaseableError,
  NoActiveSequenceError,
  NoStepsError,
} from "../domain/invoice.errors";
import type { StartFollowUpBody } from "../dto/invoices.dto";

const CHASEABLE_STATUSES = ["open", "overdue", "partial"];

export interface StartFollowUpResult {
  runId: string | null;
  created: boolean;
  status: "active" | "already_running";
}

@Injectable()
export class StartFollowUpUseCase {
  private readonly logger = new Logger(StartFollowUpUseCase.name);

  constructor(
    @Inject(START_FOLLOW_UP_REPOSITORY)
    private readonly repo: StartFollowUpRepository,
  ) {}

  async execute(invoiceId: string, businessId: string, opts?: StartFollowUpBody): Promise<StartFollowUpResult> {
    const ctx = await this.repo.getFollowUpContext(invoiceId, businessId);
    if (!ctx) throw new InvoiceNotFoundError(invoiceId);

    if (!CHASEABLE_STATUSES.includes(ctx.status)) {
      throw new InvoiceNotChaseableError(invoiceId, ctx.status);
    }

    const sequenceId = await this.resolveSequenceId(invoiceId, businessId, ctx);

    const firstStep = await this.repo.findSequenceFirstStep(sequenceId);
    if (!firstStep) throw new NoStepsError(sequenceId);

    const nextSendAt = firstSendAt(
      ctx.dueDate,
      firstStep.firstStepDelayDays,
      ctx.businessTimezone,
    );

    const { created, runId } = await this.repo.createSequenceRun({
      invoiceId,
      businessId,
      sequenceId,
      currentStepId: firstStep.firstStepId,
      status: "active",
      nextSendAt,
      startedAt: new Date(),
      firstStepSubject: opts?.subject ?? null,
      firstStepBody: opts?.body ?? null,
      firstStepIncludePaymentLink: opts?.includePaymentLink ?? null,
      firstStepSkip: opts?.sendByEmail === false ? true : null,
    });

    if (created) {
      this.logger.log({
        msg: `follow-up started for invoice ${invoiceId}`,
        event: "follow_up_started",
        invoiceId,
        businessId,
        sequenceId,
        runId,
      });
      return { runId, created: true, status: "active" };
    }

    return { runId: null, created: false, status: "already_running" };
  }

  // customer override -> business default follow-up -> none (shared rule in
  // @nudge/shared; relationship tiers are not consulted). An explicit but paused
  // override means "don't follow up this customer": it does not fall through.
  //
  // Manual start only: when nothing resolves AND the customer has no override,
  // fall back to the oldest active sequence of the business, as this endpoint
  // always did, so owners who have not got a default yet can still start a
  // follow-up. Remove once RD-06 lets owners set the default in the UI. (The
  // worker stays strict and never falls back.) 422 only if no active sequence.
  private async resolveSequenceId(
    invoiceId: string,
    businessId: string,
    ctx: {
      customerSequenceId: string | null;
      customerSequenceIsActive: boolean | null;
      businessDefaultSequenceId: string | null;
      businessDefaultSequenceIsActive: boolean | null;
    },
  ): Promise<string> {
    const resolved = resolveFollowUpSequenceId(
      ctx.customerSequenceId !== null
        ? { id: ctx.customerSequenceId, isActive: ctx.customerSequenceIsActive === true }
        : null,
      ctx.businessDefaultSequenceId !== null
        ? { id: ctx.businessDefaultSequenceId, isActive: ctx.businessDefaultSequenceIsActive === true }
        : null,
    );
    if (resolved) return resolved;

    if (ctx.customerSequenceId === null) {
      const anyActive = await this.repo.findAnyActiveSequenceId(businessId);
      if (anyActive) return anyActive;
    }
    throw new NoActiveSequenceError(invoiceId);
  }
}
