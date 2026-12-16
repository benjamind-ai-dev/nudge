import { Module } from "@nestjs/common";
import { GetDashboardSummaryUseCase } from "./application/get-dashboard-summary.use-case";
import { GetNeedsAttentionUseCase } from "./application/get-needs-attention.use-case";
import { GetRecentWinsUseCase } from "./application/get-recent-wins.use-case";
import { GetComingUpUseCase } from "./application/get-coming-up.use-case";
import { GetNeedsYouUseCase } from "./application/get-needs-you.use-case";
import { MarkNeedsYouHandledUseCase } from "./application/mark-needs-you-handled.use-case";
import { NEEDS_YOU_REPOSITORY } from "./domain/needs-you.repository";
import { PrismaNeedsYouRepository } from "./infrastructure/prisma-needs-you.repository";
import { DASHBOARD_SUMMARY_REPOSITORY } from "./domain/dashboard-summary.repository";
import { NEEDS_ATTENTION_REPOSITORY } from "./domain/needs-attention.repository";
import { RECENT_WINS_REPOSITORY } from "./domain/recent-wins.repository";
import { COMING_UP_REPOSITORY } from "./domain/coming-up.repository";
import { PrismaDashboardSummaryRepository } from "./infrastructure/prisma-dashboard-summary.repository";
import { PrismaNeedsAttentionRepository } from "./infrastructure/prisma-needs-attention.repository";
import { PrismaRecentWinsRepository } from "./infrastructure/prisma-recent-wins.repository";
import { PrismaComingUpRepository } from "./infrastructure/prisma-coming-up.repository";
import { DashboardController } from "./dashboard.controller";

@Module({
  controllers: [DashboardController],
  providers: [
    GetDashboardSummaryUseCase,
    { provide: DASHBOARD_SUMMARY_REPOSITORY, useClass: PrismaDashboardSummaryRepository },
    GetNeedsAttentionUseCase,
    { provide: NEEDS_ATTENTION_REPOSITORY, useClass: PrismaNeedsAttentionRepository },
    GetRecentWinsUseCase,
    { provide: RECENT_WINS_REPOSITORY, useClass: PrismaRecentWinsRepository },
    GetComingUpUseCase,
    { provide: COMING_UP_REPOSITORY, useClass: PrismaComingUpRepository },
    GetNeedsYouUseCase,
    MarkNeedsYouHandledUseCase,
    { provide: NEEDS_YOU_REPOSITORY, useClass: PrismaNeedsYouRepository },
  ],
})
export class DashboardModule {}
