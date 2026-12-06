import { apiClient, type RequestOptions } from "./client";

export interface SequenceSummary {
  id: string;
  businessId: string;
  name: string;
  isActive: boolean;
  stepCount: number;
  activeRuns: number;
  relationshipTier: { id: string; name: string } | null;
  createdAt: string;
  updatedAt: string;
  inUse: boolean;
  inUseReason: "running" | "assigned" | "history" | null;
}

export function getSequences(
  businessId: string,
  opts: RequestOptions = {},
): Promise<{ data: SequenceSummary[] }> {
  return apiClient("/v1/sequences", { ...opts, params: { businessId } });
}

export function deleteSequence(id: string, businessId: string): Promise<void> {
  return apiClient(`/v1/sequences/${id}`, { method: "DELETE", params: { businessId } });
}

export type CreateSequenceStep = {
  templateId?: string | null;
  stepOrder: number;
  delayDays: number;
  channel: "email" | "sms" | "email_and_sms";
  subjectTemplate?: string | null;
  bodyTemplate: string;
  smsBodyTemplate?: string | null;
  isOwnerAlert?: boolean;
  includePaymentLink?: boolean;
};

export type CreateSequenceInput = {
  businessId: string;
  name: string;
  relationshipTierId?: string | null;
  steps?: CreateSequenceStep[];
};

export interface SequenceStepDetail extends CreateSequenceStep {
  id: string;
  createdAt: string;
  updatedAt: string;
}
export interface SequenceWithSteps extends SequenceSummary {
  steps: SequenceStepDetail[];
}

export function createSequence(input: CreateSequenceInput): Promise<{ data: SequenceWithSteps }> {
  return apiClient("/v1/sequences", { method: "POST", body: input });
}

export interface EnrollResult {
  enrolled: number;
  moved: number;
  skipped: number;
  items: { invoiceId: string; outcome: string; runId: string | null }[];
}

export interface AttachCustomerResult {
  customerId: string;
  overrideSet: boolean;
  enrollment: EnrollResult;
}

export function enrollInvoices(
  sequenceId: string,
  businessId: string,
  invoiceIds: string[],
): Promise<{ data: EnrollResult }> {
  return apiClient(`/v1/sequences/${sequenceId}/enroll`, {
    params: { businessId },
    method: "POST",
    body: { invoiceIds },
  });
}

export function attachCustomer(
  sequenceId: string,
  businessId: string,
  customerId: string,
): Promise<{ data: AttachCustomerResult }> {
  return apiClient(`/v1/sequences/${sequenceId}/attach-customer`, {
    params: { businessId },
    method: "POST",
    body: { customerId },
  });
}

export function getSequence(
  id: string,
  businessId: string,
  opts: RequestOptions = {},
): Promise<{ data: SequenceWithSteps }> {
  return apiClient(`/v1/sequences/${id}`, { ...opts, params: { businessId } });
}

export function pauseSequence(id: string, businessId: string): Promise<{ data: SequenceSummary }> {
  return apiClient(`/v1/sequences/${id}/pause`, { method: "POST", params: { businessId } });
}

export function activateSequence(
  id: string,
  businessId: string,
): Promise<{ data: SequenceSummary }> {
  return apiClient(`/v1/sequences/${id}/activate`, { method: "POST", params: { businessId } });
}

export function detachCustomer(
  id: string,
  businessId: string,
  customerId: string,
): Promise<{ data: { detached: boolean; stoppedRuns: number } }> {
  return apiClient(`/v1/sequences/${id}/detach-customer`, {
    params: { businessId },
    method: "POST",
    body: { customerId },
  });
}

export function replaceSequence(
  id: string,
  businessId: string,
  input: { name: string; steps: CreateSequenceStep[] },
): Promise<{ data: SequenceWithSteps }> {
  return apiClient(`/v1/sequences/${id}`, {
    method: "PUT",
    body: { businessId, name: input.name, steps: input.steps },
  });
}
