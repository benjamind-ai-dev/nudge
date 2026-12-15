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

  // Shared rule (@nudge/shared): active override -> customer's tier sequence
  // (paused = none) -> business default (paused/missing = none). Same chain the
  // worker uses; only the old "default tier" step became the business default.
  //
  // Manual start only: when nothing resolves, fall back to the oldest active
  // sequence of the business, as this endpoint always did, so owners without a
  // default yet can still start a follow-up. Remove once RD-06 lets owners set
  // the default in the UI. (The worker stays strict and never falls back.)
  // 422 only if the business has no active sequence at all.
  private async resolveSequenceId(
    invoiceId: string,
    businessId: string,
    ctx: {
      customerSequenceId: string | null;
      customerSequenceIsActive: boolean | null;
      customerTierSequenceId: string | null;
      customerTierSequenceIsActive: boolean | null;
      businessDefaultSequenceId: string | null;
      businessDefaultSequenceIsActive: boolean | null;
    },
  ): Promise<string> {
    const resolved = resolveFollowUpSequenceId(
      ctx.customerSequenceId !== null
        ? { id: ctx.customerSequenceId, isActive: ctx.customerSequenceIsActive === true }
        : null,
      ctx.customerTierSequenceId !== null
        ? { id: ctx.customerTierSequenceId, isActive: ctx.customerTierSequenceIsActive === true }
        : null,
      ctx.businessDefaultSequenceId !== null
        ? { id: ctx.businessDefaultSequenceId, isActive: ctx.businessDefaultSequenceIsActive === true }
        : null,
    );
    if (resolved) return resolved;

    // Old order was tier -> default -> any active: a paused tier still lets a manual start use
    // the business default before the oldest-active fallback.
    if (ctx.businessDefaultSequenceId !== null && ctx.businessDefaultSequenceIsActive === true) {
      return ctx.businessDefaultSequenceId;
    }

    const anyActive = await this.repo.findAnyActiveSequenceId(businessId);
    if (anyActive) return anyActive;
    throw new NoActiveSequenceError(invoiceId);
  }
}
