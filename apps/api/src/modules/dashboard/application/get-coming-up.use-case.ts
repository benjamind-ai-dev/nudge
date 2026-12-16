import { Inject, Injectable } from "@nestjs/common";
import { COMING_UP_REPOSITORY, type ComingUpRepository } from "../domain/coming-up.repository";
import type { ComingUp } from "../domain/coming-up-item.entity";

/** Home "Coming up this week": how far ahead to look. */
export const COMING_UP_WINDOW_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

@Injectable()
export class GetComingUpUseCase {
  constructor(
    @Inject(COMING_UP_REPOSITORY)
    private readonly repo: ComingUpRepository,
  ) {}

  execute(businessId: string, limit: number): Promise<ComingUp> {
    const until = new Date(Date.now() + COMING_UP_WINDOW_DAYS * DAY_MS);
    return this.repo.list(businessId, until, limit);
  }
}
