import { DomainError } from "../../../common/errors/domain.error";

/** No reply or owner-alert call with this id in the business. */
export class NeedsYouMessageNotFoundError extends DomainError {
  readonly httpStatus = 404;

  constructor(public readonly messageId: string) {
    super(`No reply or call reminder ${messageId} to mark handled`);
    this.name = "NeedsYouMessageNotFoundError";
  }
}
