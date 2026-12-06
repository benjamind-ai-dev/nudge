import { apiClient, type RequestOptions } from "./client";

export interface RelationshipTierSummary {
  id: string;
  name: string;
}

export interface CustomerListItem {
  id: string;
  businessId: string;
  companyName: string;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  relationshipTier: RelationshipTierSummary | null;
  sequenceId: string | null;
  paymentTerms: string | null;
  avgDaysToPay: number | null;
  totalOutstanding: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerListPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface GetCustomersParams {
  businessId: string;
  search?: string;
  hasOverdue?: boolean;
  limit?: number;
  page?: number;
}

export function getCustomers(
  params: GetCustomersParams,
  opts: RequestOptions = {},
): Promise<{ data: CustomerListItem[]; pagination: CustomerListPagination }> {
  return apiClient("/v1/customers", {
    ...opts,
    // hasOverdue is a flag: only sent when true, as before.
    params: { ...params, hasOverdue: params.hasOverdue || undefined },
  });
}
