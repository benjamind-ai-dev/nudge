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

    const sequenceId = this.resolveSequenceId(invoiceId, ctx);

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
  // @nudge/shared). Relationship tiers are not consulted. A paused override
  // falls through to the default; a paused/missing default means no follow-up
  // can be started, so we refuse with NoActiveSequenceError.
  private resolveSequenceId(
    invoiceId: string,
    ctx: {
      customerSequenceId: string | null;
      customerSequenceIsActive: boolean | null;
      businessDefaultSequenceId: string | null;
      businessDefaultSequenceIsActive: boolean | null;
    },
  ): string {
    const sequenceId = resolveFollowUpSequenceId(
      ctx.customerSequenceId !== null
        ? { id: ctx.customerSequenceId, isActive: ctx.customerSequenceIsActive === true }
        : null,
      ctx.businessDefaultSequenceId !== null
        ? { id: ctx.businessDefaultSequenceId, isActive: ctx.businessDefaultSequenceIsActive === true }
        : null,
    );
    if (!sequenceId) throw new NoActiveSequenceError(invoiceId);
    return sequenceId;
  }
}
