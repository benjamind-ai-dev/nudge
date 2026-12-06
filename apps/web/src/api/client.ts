import axios, { AxiosHeaders, isAxiosError, isCancel, type AxiosError } from "axios";

const BASE_URL = import.meta.env.VITE_API_URL || "http://localhost:3000";

/** Reads (GET) that hang longer than this fail as `timeout` instead of spinning
 *  forever. Writes get no client timeout: the server keeps working after the
 *  client gives up, so timing out a POST invites a duplicate click. */
export const REQUEST_TIMEOUT_MS = 20_000;

type TokenGetter = () => Promise<string | null>;

let tokenGetter: TokenGetter | null = null;

export function setTokenGetter(fn: TokenGetter): void {
  tokenGetter = fn;
}

export type ApiErrorCode = "http" | "network" | "timeout" | "cancelled" | "unknown";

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
    if (error.code === "cancelled" || error.code === "unknown") return false;
    if (error.status >= 400 && error.status < 500) return false;
  }
  return failureCount < 2;
}

/** The single configured HTTP client for the web app. */
export const http = axios.create({
  baseURL: BASE_URL,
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
  // Not from the transport (e.g. Clerk getToken() rejecting in the request
  // interceptor): don't dress it up as a retryable network blip.
  if (!isAxiosError(error)) {
    return new ApiError(error instanceof Error ? error.message : "Request failed", 0, {
      code: "unknown",
    });
  }

  const axiosError = error as AxiosError<ErrorEnvelope>;
  // With clarifyTimeoutError a real timeout is ETIMEDOUT; ECONNABORTED is then a
  // browser-side abort (navigation away), not a timeout.
  if (axiosError.code === "ETIMEDOUT") {
    return new ApiError("Request timed out", 0, { code: "timeout" });
  }
  if (axiosError.code === "ECONNABORTED") {
    return new ApiError("Request aborted", 0, { code: "cancelled" });
  }
  if (!axiosError.response) {
    return new ApiError("Network error", 0, { code: "network" });
  }

  const { status, data } = axiosError.response;
  return new ApiError(serverMessage(data?.message) ?? `API error: ${status}`, status, {
    details: data?.details,
  });
}

/** NestJS can send `message` as a string or a string[] (validation errors). */
function serverMessage(message: unknown): string | null {
  if (typeof message === "string" && message) return message;
  if (Array.isArray(message)) {
    const parts = message.filter((m): m is string => typeof m === "string" && m.length > 0);
    if (parts.length) return parts.join(", ");
  }
  return null;
}

export type QueryParamValue = string | number | boolean | null | undefined;
export type QueryParams = Record<string, QueryParamValue>;

/** Passed by TanStack Query (`queryFn: ({ signal }) => ...`) so leaving a page
 *  or changing a filter aborts the in-flight request. */
export interface RequestOptions {
  signal?: AbortSignal;
}

export interface ApiClientOptions extends RequestOptions {
  method?: string;
  /** Query string. `undefined`, `null` and `""` are dropped; values are URL-encoded.
   *  `false` IS sent (`flag=false`): API boolean flags parse "false" as false. */
  params?: QueryParams;
  /** Request body: a plain object (serialized to JSON) or a pre-serialized string. */
  body?: unknown;
  headers?: HeadersInit;
}

function cleanParams(params: QueryParams | undefined): Record<string, string | number | boolean> | undefined {
  if (!params) return undefined;
  const out: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== null && value !== "") out[key] = value;
  }
  return out;
}

/**
 * Typed request helper used by every `api/*.api.ts` function. Resolves to the
 * response body, or `undefined` for an empty (204) response.
 */
export async function apiClient<T>(path: string, options?: ApiClientOptions): Promise<T> {
  const method = (options?.method ?? "GET").toUpperCase();
  const response = await http.request<T>({
    url: path,
    method,
    params: cleanParams(options?.params),
    data: options?.body ?? undefined,
    // Normalizes every HeadersInit shape (object, Headers, [k, v][] pairs).
    headers: options?.headers ? Object.fromEntries(new Headers(options.headers)) : undefined,
    signal: options?.signal ?? undefined,
    timeout: method === "GET" ? REQUEST_TIMEOUT_MS : 0,
    transitional: { clarifyTimeoutError: true },
  });

  if (response.status === 204 || response.data === "" || response.data === undefined) {
    return undefined as T;
  }
  return response.data;
}
