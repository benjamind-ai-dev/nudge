import type { ComingUp } from "./coming-up-item.entity";

export const COMING_UP_REPOSITORY = Symbol("COMING_UP_REPOSITORY");

export interface ComingUpRepository {
  /**
   * Emails the worker will send on or before `until`, soonest first: active runs
   * with a next step whose invoice is sendable (same rule the worker sends by).
   * Paused runs and held runs (disconnected, unpaid) are left out.
   */
  list(businessId: string, until: Date, limit: number): Promise<ComingUp>;
}
