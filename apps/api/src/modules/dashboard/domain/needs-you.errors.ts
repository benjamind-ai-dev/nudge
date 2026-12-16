import { DomainError } from "../../../common/errors/domain.error";

/** No reply or owner-alert call with this id in the business. */
export class NeedsYouMessageNotFoundError extends DomainError {
  readonly httpStatus = 404;

  constructor(public readonly messageId: string) {
    super(`No reply or call reminder ${messageId} to mark handled`);
    this.name = "NeedsYouMessageNotFoundError";
  }
}

/** Something newer came in after Home showed the row: refresh, it stays open. */
export class NeedsYouRowChangedError extends DomainError {
  readonly httpStatus = 409;

  constructor(public readonly messageId: string) {
    super(
      `Something new came in on ${messageId} after it was shown; refresh to see it`,
    );
    this.name = "NeedsYouRowChangedError";
  }
}
