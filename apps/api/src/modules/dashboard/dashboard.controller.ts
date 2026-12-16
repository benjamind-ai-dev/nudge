import { Body, Controller, Get, HttpCode, Param, Post, Query } from "@nestjs/common";
import { AccountId } from "../../common/decorators/account-id.decorator";
import { ZodValidationPipe } from "../../common/pipes/zod-validation.pipe";
import { BusinessAuthorizationService } from "../../common/auth-context/business-authorization.service";
import { GetDashboardSummaryUseCase } from "./application/get-dashboard-summary.use-case";
import { GetNeedsAttentionUseCase } from "./application/get-needs-attention.use-case";
import { GetRecentWinsUseCase } from "./application/get-recent-wins.use-case";
import { GetComingUpUseCase } from "./application/get-coming-up.use-case";
import { GetNeedsYouUseCase } from "./application/get-needs-you.use-case";
import { MarkNeedsYouHandledUseCase } from "./application/mark-needs-you-handled.use-case";
import {
  comingUpQuerySchema,
  type ComingUpQuery,
  dashboardSummaryQuerySchema,
  type DashboardSummaryQuery,
  needsAttentionQuerySchema,
  needsYouHandledBodySchema,
  type NeedsYouHandledBody,
  needsYouHandledParamsSchema,
  type NeedsYouHandledParams,
  needsYouHandledQuerySchema,
  type NeedsYouHandledQuery,
  needsYouQuerySchema,
  type NeedsYouQuery,
  type NeedsAttentionQuery,
  recentWinsQuerySchema,
  type RecentWinsQuery,
} from "./dto/dashboard.dto";

@Controller("v1/dashboard")
export class DashboardController {
  constructor(
    private readonly getDashboardSummary: GetDashboardSummaryUseCase,
    private readonly getNeedsAttention: GetNeedsAttentionUseCase,
    private readonly getRecentWins: GetRecentWinsUseCase,
    private readonly getComingUp: GetComingUpUseCase,
    private readonly getNeedsYou: GetNeedsYouUseCase,
    private readonly markNeedsYouHandled: MarkNeedsYouHandledUseCase,
    private readonly businessAuth: BusinessAuthorizationService,
  ) {}

  @Get("summary")
  async summary(
    @AccountId() clerkUserId: string,
    @Query(new ZodValidationPipe(dashboardSummaryQuerySchema))
    query: DashboardSummaryQuery,
  ) {
    await this.businessAuth.assertCallerOwnsBusiness(clerkUserId, query.businessId);
    const data = await this.getDashboardSummary.execute(query.businessId);
    return { data };
  }

  @Get("needs-attention")
  async needsAttention(
    @AccountId() clerkUserId: string,
    @Query(new ZodValidationPipe(needsAttentionQuerySchema))
    query: NeedsAttentionQuery,
  ) {
    await this.businessAuth.assertCallerOwnsBusiness(clerkUserId, query.businessId);
    const data = await this.getNeedsAttention.execute(query.businessId, query.limit);
    return { data };
  }

  @Get("recent-wins")
  async recentWins(
    @AccountId() clerkUserId: string,
    @Query(new ZodValidationPipe(recentWinsQuerySchema))
    query: RecentWinsQuery,
  ) {
    await this.businessAuth.assertCallerOwnsBusiness(clerkUserId, query.businessId);
    const data = await this.getRecentWins.execute(query.businessId, query.limit);
    return { data };
  }

  /** Home "Needs you" (RD-03, D7): the rows, their total and whether the account is new. */
  @Get("needs-you")
  async needsYou(
    @AccountId() clerkUserId: string,
    @Query(new ZodValidationPipe(needsYouQuerySchema))
    query: NeedsYouQuery,
  ) {
    await this.businessAuth.assertCallerOwnsBusiness(clerkUserId, query.businessId);
    const data = await this.getNeedsYou.execute(query.businessId, query.limit);
    return { data };
  }

  /** "Mark handled" on a REPLY or CALL row. */
  @Post("needs-you/:messageId/handled")
  @HttpCode(200)
  async needsYouHandled(
    @AccountId() clerkUserId: string,
    @Param(new ZodValidationPipe(needsYouHandledParamsSchema))
    params: NeedsYouHandledParams,
    @Query(new ZodValidationPipe(needsYouHandledQuerySchema))
    query: NeedsYouHandledQuery,
    @Body(new ZodValidationPipe(needsYouHandledBodySchema))
    body: NeedsYouHandledBody,
  ) {
    await this.businessAuth.assertCallerOwnsBusiness(clerkUserId, query.businessId);
    await this.markNeedsYouHandled.execute(query.businessId, params.messageId, new Date(body.seenAt));
    return { data: { handled: true } };
  }

  @Get("coming-up")
  async comingUp(
    @AccountId() clerkUserId: string,
    @Query(new ZodValidationPipe(comingUpQuerySchema))
    query: ComingUpQuery,
  ) {
    await this.businessAuth.assertCallerOwnsBusiness(clerkUserId, query.businessId);
    const data = await this.getComingUp.execute(query.businessId, query.limit);
    return { data };
  }
}
