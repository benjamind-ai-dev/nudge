import { apiClient, type RequestOptions } from "./client";

export type InvoiceStatus =
  | "open"
  | "overdue"
  | "partial"
  | "paid"
  | "voided"
  | "disputed";

export interface InvoiceSequenceRun {
  id: string;
  status: string;
}

export interface InvoiceListItem {
  id: string;
  invoiceNumber: string | null;
  reference: string | null;
  description: string | null;
  status: InvoiceStatus;
  amountCents: number;
  amountPaidCents: number;
  balanceDueCents: number;
  currency: string;
  daysOverdue: number;
  dueDate: string; // ISO 8601
  issuedDate: string | null;
  paymentLinkUrl: string | null;
  customer: { id: string; companyName: string };
  sequenceRun: InvoiceSequenceRun | null;
}

export interface InvoicePagination {
  limit: number;
  total: number;
  nextCursor: string | null;
  hasMore: boolean;
}

export interface ListInvoicesParams {
  businessId: string;
  customerId?: string;
  limit?: number;
  cursor?: string;
  status?: InvoiceStatus;
  sortBy?: "amount_cents" | "due_date" | "days_overdue" | "customer_name";
  sortOrder?: "asc" | "desc";
}

export interface StartFollowUpResult {
  runId: string | null;
  created: boolean;
  status: "active" | "already_running";
}

export function listInvoices(
  params: ListInvoicesParams,
  opts: RequestOptions = {},
): Promise<{ data: InvoiceListItem[]; pagination: InvoicePagination }> {
  return apiClient("/v1/invoices", { ...opts, params: { ...params } });
}

export interface StartFollowUpBody {
  includePaymentLink?: boolean;
  sendByEmail?: boolean;
  subject?: string;
  body?: string;
}

export function startFollowUp(
  invoiceId: string,
  businessId: string,
  body?: StartFollowUpBody,
): Promise<{ data: StartFollowUpResult }> {
  return apiClient(`/v1/invoices/${invoiceId}/start-follow-up`, {
    method: "POST",
    params: { businessId },
    body,
  });
}

/** Mirrors `InvoiceBucketTotals` in `@nudge/shared` (RD-12); the web app keeps local copies of API types. */
export interface InvoiceBucketTotal {
  totalCents: number;
  count: number;
}

export interface InvoiceBucketTotals {
  notDue: InvoiceBucketTotal;
  followingUp: InvoiceBucketTotal;
  notFollowedUp: InvoiceBucketTotal & { oldestDaysOverdue: number | null };
  paid: InvoiceBucketTotal;
}

export function getInvoiceBuckets(
  businessId: string,
  opts: RequestOptions = {},
): Promise<{ data: InvoiceBucketTotals }> {
  return apiClient("/v1/invoices/buckets", { ...opts, params: { businessId } });
}
