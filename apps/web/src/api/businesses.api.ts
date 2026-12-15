import { apiClient, type RequestOptions } from "./client";

export interface BusinessConnection {
  provider: string;
  status: string;
  /** When the business last finished a sync (ISO 8601 UTC); null before the first one. */
  lastSyncAt: string | null;
}

export interface BusinessWithConnections {
  id: string;
  name: string;
  accountingProvider: "quickbooks" | "xero";
  senderName: string;
  senderEmail: string;
  timezone: string;
  emailSignature: string | null;
  isActive: boolean;
  connections: BusinessConnection[];
}

export interface CreateBusinessInput {
  name: string;
  accountingProvider: "quickbooks" | "xero";
  senderName: string;
  senderEmail: string;
  timezone: string;
  emailSignature?: string;
}

export interface Business {
  id: string;
  name: string;
  accountingProvider: "quickbooks" | "xero";
  senderName: string;
  senderEmail: string;
  timezone: string;
  emailSignature: string | null;
}

export function createBusiness(
  input: CreateBusinessInput,
): Promise<{ data: { id: string } }> {
  return apiClient<{ data: { id: string } }>("/v1/businesses", {
    method: "POST",
    body: input,
  });
}

export function listBusinesses(
  opts: RequestOptions = {},
): Promise<{ data: BusinessWithConnections[] }> {
  return apiClient<{ data: BusinessWithConnections[] }>("/v1/businesses", opts);
}

export interface ManualSyncResult {
  message: string;
  jobId: string;
}

export function triggerManualSync(
  businessId: string,
  opts: { full?: boolean } = {},
): Promise<{ data: ManualSyncResult }> {
  return apiClient<{ data: ManualSyncResult }>(`/v1/businesses/${businessId}/sync`, {
    method: "POST",
    body: opts.full ? { full: true } : {},
  });
}
