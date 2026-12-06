import axios, { AxiosHeaders, isAxiosError, isCancel, type AxiosError } from "axios";

const BASE_URL = import.meta.env.VITE_API_URL || "http://localhost:3000";

/** Requests that hang longer than this fail as `timeout` instead of spinning forever. */
export const REQUEST_TIMEOUT_MS = 20_000;

type TokenGetter = () => Promise<string | null>;

let tokenGetter: TokenGetter | null = null;

export function setTokenGetter(fn: TokenGetter): void {
  tokenGetter = fn;
}

export type ApiErrorCode = "http" | "network" | "timeout" | "cancelled";

/** Error thrown for every failed request. Carries the HTTP status so callers
 *  (and the TanStack Query retry policy) can branch on it — notably to STOP
 *  retrying 4xx like 429, which otherwise multiplies a rate-limit trip.
 *  `status` is 0 when no response arrived (network, timeout, cancelled). */
export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly details?: unknown;

  constructor(
    message: string,
    status: number,
    opts: { code?: ApiErrorCode; details?: unknown } = {},
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = opts.code ?? "http";
    this.details = opts.details;
  }
}

/**
 * Default TanStack Query retry policy. Never retry client errors (4xx) — a 429
 * rate-limit must back off, not hammer; retrying it deepens the spiral. Never
 * retry a cancelled request. Retry transient server/network errors a couple of
 * times. Retries live here only — the HTTP client itself never retries.
 */
export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  if (error instanceof ApiError) {
    if (error.code === "cancelled") return false;
    if (error.status >= 400 && error.status < 500) return false;
  }
  return failureCount < 2;
}

/** The single configured HTTP client for the web app. */
export const http = axios.create({
  baseURL: BASE_URL,
  timeout: REQUEST_TIMEOUT_MS,
  headers: { "Content-Type": "application/json" },
});

http.interceptors.request.use(async (config) => {
  const token = await tokenGetter?.();
  const headers = AxiosHeaders.from(config.headers);
  // The Clerk token always wins over any caller-provided Authorization header.
  if (token) headers.set("Authorization", `Bearer ${token}`);
  else headers.delete("Authorization");
  config.headers = headers;
  return config;
});

// Every failure leaves the client as a typed ApiError. A 401 is NOT turned into
// a global sign-out: the API also returns 401 "Caller not provisioned" while a
// brand-new user's account is still being created during onboarding.
http.interceptors.response.use(
  (response) => response,
  (error: unknown) => Promise.reject(toApiError(error)),
);

interface ErrorEnvelope {
  message?: unknown;
  details?: unknown;
}

function toApiError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (isCancel(error)) return new ApiError("Request cancelled", 0, { code: "cancelled" });
  if (!isAxiosError(error)) {
    return new ApiError(error instanceof Error ? error.message : "Request failed", 0, {
      code: "network",
    });
  }

  const axiosError = error as AxiosError<ErrorEnvelope>;
  if (axiosError.code === "ECONNABORTED" || axiosError.code === "ETIMEDOUT") {
    return new ApiError("Request timed out", 0, { code: "timeout" });
  }
  if (!axiosError.response) {
    return new ApiError("Network error", 0, { code: "network" });
  }

  const { status, data } = axiosError.response;
  const message =
    typeof data?.message === "string" && data.message ? data.message : `API error: ${status}`;
  return new ApiError(message, status, { details: data?.details });
}

/**
 * Typed request helper used by every `api/*.api.ts` function. Accepts the same
 * `RequestInit`-style options the endpoints already pass (method, JSON string
 * body, headers, signal) and resolves to the response body, or `undefined` for
 * an empty (204) response.
 */
export async function apiClient<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await http.request<T>({
    url: path,
    method: options?.method ?? "GET",
    data: options?.body ?? undefined,
    headers: options?.headers as Record<string, string> | undefined,
    signal: options?.signal ?? undefined,
  });

  if (response.status === 204 || response.data === "" || response.data === undefined) {
    return undefined as T;
  }
  return response.data;
}
