import { z } from "zod";

export const dashboardSummaryQuerySchema = z.object({
  businessId: z.string().uuid(),
});
export type DashboardSummaryQuery = z.infer<typeof dashboardSummaryQuerySchema>;

export const needsAttentionQuerySchema = z.object({
  businessId: z.string().uuid(),
  limit: z.coerce.number().int().min(1).max(50).optional().default(10),
});
export type NeedsAttentionQuery = z.infer<typeof needsAttentionQuerySchema>;

export const recentWinsQuerySchema = z.object({
  businessId: z.string().uuid(),
  limit: z.coerce.number().int().min(1).max(50).optional().default(5),
});
export type RecentWinsQuery = z.infer<typeof recentWinsQuerySchema>;

export const comingUpQuerySchema = z.object({
  businessId: z.string().uuid(),
  limit: z.coerce.number().int().min(1).max(50).optional().default(10),
});
export type ComingUpQuery = z.infer<typeof comingUpQuerySchema>;

export const needsYouQuerySchema = z.object({
  businessId: z.string().uuid(),
  limit: z.coerce.number().int().min(1).max(50).optional().default(20),
});
export type NeedsYouQuery = z.infer<typeof needsYouQuerySchema>;

export const needsYouHandledParamsSchema = z.object({
  messageId: z.string().uuid(),
});
export type NeedsYouHandledParams = z.infer<typeof needsYouHandledParamsSchema>;

export const needsYouHandledQuerySchema = z.object({
  businessId: z.string().uuid(),
});
export type NeedsYouHandledQuery = z.infer<typeof needsYouHandledQuerySchema>;

/** The row's time as Home showed it (`repliedAt` / `alertedAt`): nothing newer is handled. */
export const needsYouHandledBodySchema = z.object({
  seenAt: z.string().datetime({ offset: true }),
});
export type NeedsYouHandledBody = z.infer<typeof needsYouHandledBodySchema>;
