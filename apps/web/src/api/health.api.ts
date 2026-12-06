import { apiClient, type RequestOptions } from "./client";

export interface HealthResponse {
  status: "ok" | "degraded";
  version: string;
  checks: Record<string, "ok" | "error">;
}

export function getHealth(opts: RequestOptions = {}): Promise<HealthResponse> {
  return apiClient<HealthResponse>("/v1/health", opts);
}
