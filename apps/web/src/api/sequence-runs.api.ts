import { apiClient, type RequestOptions } from "./client";

export type SequenceRunStatus = "active" | "paused" | "stopped" | "completed";

export type StepChannel = "email" | "sms" | "email_and_sms";

export interface SequenceRunListItem {
  id: string;
  status: SequenceRunStatus;
  pausedReason: string | null;
  stoppedReason: string | null;
  nextSendAt: string | null;
  startedAt: string;
  completedAt: string | null;
  invoice: {
    id: string;
    invoiceNumber: string | null;
    amountCents: number;
    balanceDueCents: number;
    status: string;
  };
  customer: {
    id: string;
    companyName: string;
  };
  currentStep: {
    stepOrder: number;
    channel: StepChannel;
  } | null;
}

export interface ListSequenceRunsParams {
  businessId: string;
  sequenceId?: string;
  status?: SequenceRunStatus;
  customerId?: string;
  invoiceId?: string;
  limit?: number;
  page?: number;
}

export function listSequenceRuns(
  params: ListSequenceRunsParams,
  opts: RequestOptions = {},
): Promise<{
  data: SequenceRunListItem[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}> {
  return apiClient("/v1/sequence-runs", { ...opts, params: { ...params } });
}

export function stopSequenceRun(
  id: string,
  businessId: string,
): Promise<{ data: SequenceRunListItem }> {
  return apiClient(`/v1/sequence-runs/${id}/stop`, {
    method: "POST",
    params: { businessId },
    body: { reason: "manual_stop" },
  });
}
