import { Inject, Injectable } from "@nestjs/common";
import {
  NEEDS_YOU_REPOSITORY,
  type NeedsYouRepository,
} from "../domain/needs-you.repository";
import {
  NeedsYouMessageNotFoundError,
  NeedsYouRowChangedError,
} from "../domain/needs-you.errors";

/** "Mark handled" on a REPLY or CALL row: it leaves Home's "Needs you". */
@Injectable()
export class MarkNeedsYouHandledUseCase {
  constructor(
    @Inject(NEEDS_YOU_REPOSITORY)
    private readonly repo: NeedsYouRepository,
  ) {}

  async execute(
    businessId: string,
    messageId: string,
    seenAt: Date,
  ): Promise<void> {
    const result = await this.repo.markHandled(businessId, messageId, seenAt);
    if (result === "not_found")
      throw new NeedsYouMessageNotFoundError(messageId);
    if (result === "changed") throw new NeedsYouRowChangedError(messageId);
  }
}
