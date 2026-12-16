import { Inject, Injectable } from "@nestjs/common";
import type { InvoiceBucketTotals } from "@nudge/shared";
import { INVOICE_REPOSITORY, type InvoiceRepository } from "../domain/invoice.repository";

/** Sums and counts per invoice bucket (RD-12): the Home bar and the Invoices tabs. */
@Injectable()
export class GetInvoiceBucketsUseCase {
  constructor(
    @Inject(INVOICE_REPOSITORY)
    private readonly repo: InvoiceRepository,
  ) {}

  execute(businessId: string): Promise<InvoiceBucketTotals> {
    return this.repo.getBucketTotals(businessId, new Date());
  }
}
