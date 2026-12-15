import { Inject, Injectable } from "@nestjs/common";
import { SEQUENCE_REPOSITORY, type SequenceRepository } from "../domain/sequence.repository";
import type { SequenceSummary } from "../domain/sequence.entity";
import {
  CannotDefaultEmptySequenceError,
  CannotDefaultPausedSequenceError,
  SequenceNotFoundError,
} from "../domain/sequence.errors";

@Injectable()
export class SetDefaultSequenceUseCase {
  constructor(@Inject(SEQUENCE_REPOSITORY) private readonly repo: SequenceRepository) {}

  /**
   * Makes this follow-up the business's default; the previous default is unset atomically.
   * Refuses a follow-up that could not send anything (paused, or no steps) because every
   * customer without an override would silently stop being followed up.
   */
  async execute(id: string, businessId: string): Promise<SequenceSummary> {
    const existing = await this.repo.findById(id, businessId);
    if (!existing) throw new SequenceNotFoundError(id);
    if (!existing.isActive) throw new CannotDefaultPausedSequenceError(id);
    if (existing.stepCount === 0) throw new CannotDefaultEmptySequenceError(id);
    return this.repo.setDefault(id, businessId);
  }
}
