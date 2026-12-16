import { Inject, Injectable } from "@nestjs/common";
import { NEEDS_YOU_REPOSITORY, type NeedsYouRepository } from "../domain/needs-you.repository";
import type { NeedsYou } from "../domain/needs-you-item.entity";

/** Home "Needs you": what the owner must act on (RD-03, D7). */
@Injectable()
export class GetNeedsYouUseCase {
  constructor(
    @Inject(NEEDS_YOU_REPOSITORY)
    private readonly repo: NeedsYouRepository,
  ) {}

  execute(businessId: string, limit: number): Promise<NeedsYou> {
    return this.repo.list(businessId, new Date(), limit);
  }
}
