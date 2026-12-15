import { Inject, Injectable } from "@nestjs/common";
import { SEQUENCE_REPOSITORY, type SequenceRepository } from "../domain/sequence.repository";
import type { SequenceSummary } from "../domain/sequence.entity";

@Injectable()
export class SetDefaultSequenceUseCase {
  constructor(@Inject(SEQUENCE_REPOSITORY) private readonly repo: SequenceRepository) {}

  /** Makes this follow-up the business's default; the previous default is unset atomically. */
  async execute(id: string, businessId: string): Promise<SequenceSummary> {
    return this.repo.setDefault(id, businessId);
  }
}
