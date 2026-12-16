import type {
  InvoiceDetail,
  InvoiceListItem,
  InvoiceSortField,
  InvoiceSortOrder,
  InvoiceStatus,
} from "./invoice.entity";
import type { InvoiceBucket } from "../../../common/invoices/invoice-buckets";

export const INVOICE_REPOSITORY = Symbol("InvoiceRepository");

export interface InvoiceListFilter {
  businessId: string;
  limit: number;
  /** Invoice id to page after (keyset cursor). Omitted for the first page. */
  cursor?: string;
  status?: InvoiceStatus;
  customerId?: string;
  minAmount?: number;
  maxAmount?: number;
  dueBefore?: Date;
  dueAfter?: Date;
  /** One of the shared buckets (RD-12): the Invoices tabs. */
  followUpState?: InvoiceBucket;
  sortBy: InvoiceSortField;
  sortOrder: InvoiceSortOrder;
}

export interface InvoiceListResult {
  items: InvoiceListItem[];
  total: number;
  /** Cursor for the next page, or null when there are no more rows. */
  nextCursor: string | null;
}

// Minimal shape needed by CreatePaymentLinkUseCase to decide whether to skip
// the Stripe call (existing URL), throw (paid/voided), or proceed.
export interface InvoicePaymentLinkContext {
  id: string;
  invoiceNumber: string | null;
  status: InvoiceStatus;
  balanceDueCents: number;
  paymentLinkUrl: string | null;
  customer: {
    companyName: string;
  };
}

export interface BucketTotal {
  totalCents: number;
  count: number;
}

/** Sums and counts per bucket. Unpaid buckets sum `balanceDueCents`, paid sums `amountCents`. */
export interface InvoiceBucketTotals {
  notDue: BucketTotal;
  followingUp: BucketTotal;
  notFollowedUp: BucketTotal & {
    /** Days past due of the oldest one, or null when there are none. */
    oldestDaysOverdue: number | null;
  };
  paid: BucketTotal;
}

export interface InvoiceRepository {
  findManyByFilter(filter: InvoiceListFilter): Promise<InvoiceListResult>;
  getBucketTotals(businessId: string, now: Date): Promise<InvoiceBucketTotals>;
  findDetailById(id: string, businessId: string): Promise<InvoiceDetail | null>;
  findForPaymentLink(
    id: string,
    businessId: string,
  ): Promise<InvoicePaymentLinkContext | null>;
  updatePaymentLinkUrl(
    id: string,
    businessId: string,
    paymentLinkUrl: string,
  ): Promise<void>;
}
