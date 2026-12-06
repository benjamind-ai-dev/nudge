import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  AxiosError,
  AxiosHeaders,
  CanceledError,
  type AxiosAdapter,
  type AxiosResponse,
  type InternalAxiosRequestConfig,
} from "axios";
import {
  apiClient,
  http,
  setTokenGetter,
  ApiError,
  shouldRetryQuery,
  REQUEST_TIMEOUT_MS,
} from "./client";

type Reply = { status: number; data?: unknown };

/** Fake transport: runs the real interceptors, never touches the network. */
function mockAdapter(reply: Reply | ((config: InternalAxiosRequestConfig) => never)) {
  const adapter = vi.fn<AxiosAdapter>(async (config) => {
    if (typeof reply === "function") return reply(config);
    const response: AxiosResponse = {
      data: reply.data ?? "",
      status: reply.status,
      statusText: "",
      headers: {},
      config,
    };
    if (reply.status >= 200 && reply.status < 300) return response;
    throw new AxiosError("Request failed", "ERR_BAD_RESPONSE", config, null, response);
  });
  http.defaults.adapter = adapter;
  return adapter;
}

const sentConfig = (adapter: ReturnType<typeof mockAdapter>) =>
  adapter.mock.calls[0][0] as InternalAxiosRequestConfig;

const sentHeader = (adapter: ReturnType<typeof mockAdapter>, name: string) =>
  AxiosHeaders.from(sentConfig(adapter).headers).get(name);

describe("apiClient", () => {
  const originalAdapter = http.defaults.adapter;

  beforeEach(() => {
    setTokenGetter(async () => null);
  });

  afterEach(() => {
    http.defaults.adapter = originalAdapter;
  });

  it("requests the path against the configured base URL with a timeout", async () => {
    const adapter = mockAdapter({ status: 200, data: { data: "ok" } });

    await apiClient("/v1/health");

    const config = sentConfig(adapter);
    expect(config.url).toBe("/v1/health");
    expect(config.baseURL).toMatch(/^https?:\/\//);
    expect(config.timeout).toBe(REQUEST_TIMEOUT_MS);
  });

  it("sends JSON content type, method, body and abort signal from the RequestInit options", async () => {
    const adapter = mockAdapter({ status: 200, data: { data: {} } });
    const signal = new AbortController().signal;

    await apiClient("/v1/templates", { method: "POST", body: JSON.stringify({ a: 1 }), signal });

    const config = sentConfig(adapter);
    expect(config.method).toBe("post");
    expect(config.data).toBe('{"a":1}');
    expect(config.signal).toBe(signal);
    expect(sentHeader(adapter, "Content-Type")).toBe("application/json");
  });

  it("sends params as the query string, dropping undefined, null and empty values", async () => {
    const adapter = mockAdapter({ status: 200 });

    await apiClient("/v1/invoices", {
      params: { businessId: "b1", limit: 20, hasOverdue: true, cursor: undefined, search: "", status: null },
    });

    const config = sentConfig(adapter);
    expect(config.params).toEqual({ businessId: "b1", limit: 20, hasOverdue: true });
    expect(http.getUri(config)).toMatch(/\/v1\/invoices\?businessId=b1&limit=20&hasOverdue=true$/);
  });

  it("URL-encodes param values", async () => {
    const adapter = mockAdapter({ status: 200 });
    await apiClient("/v1/customers", { params: { search: "a&b=c" } });
    expect(http.getUri(sentConfig(adapter))).toContain("search=a%26b%3Dc");
  });

  it("serializes an object body to JSON", async () => {
    const adapter = mockAdapter({ status: 200 });
    await apiClient("/v1/templates", { method: "POST", body: { name: "Gentle", steps: [1] } });
    expect(sentConfig(adapter).data).toBe('{"name":"Gentle","steps":[1]}');
  });

  it("injects the Clerk token as a bearer header", async () => {
    setTokenGetter(async () => "test-token-123");
    const adapter = mockAdapter({ status: 200 });

    await apiClient("/test");

    expect(sentHeader(adapter, "Authorization")).toBe("Bearer test-token-123");
  });

  it("sends no Authorization header when there is no token", async () => {
    const adapter = mockAdapter({ status: 200 });
    await apiClient("/test", { headers: { Authorization: "Bearer stale" } });
    expect(sentHeader(adapter, "Authorization")).toBeUndefined();
  });

  it("lets the Clerk token win over a caller-provided Authorization header", async () => {
    setTokenGetter(async () => "clerk-token");
    const adapter = mockAdapter({ status: 200 });

    await apiClient("/test", { headers: { Authorization: "Bearer attacker-token" } });

    expect(sentHeader(adapter, "Authorization")).toBe("Bearer clerk-token");
  });

  it("resolves to the parsed body for a 200", async () => {
    const payload = { data: { id: "123", name: "Test Template" } };
    mockAdapter({ status: 200, data: payload });

    await expect(apiClient<typeof payload>("/v1/templates/123")).resolves.toEqual(payload);
  });

  it("resolves to undefined for a 204 No Content", async () => {
    mockAdapter({ status: 204 });
    await expect(apiClient("/v1/templates/abc", { method: "DELETE" })).resolves.toBeUndefined();
  });

  it("throws an ApiError with the server message, status and details", async () => {
    mockAdapter({
      status: 400,
      data: { statusCode: 400, error: "Validation Error", message: "Invalid input", details: { name: ["Required"] } },
    });

    await expect(apiClient("/test")).rejects.toMatchObject({
      name: "ApiError",
      status: 400,
      code: "http",
      message: "Invalid input",
      details: { name: ["Required"] },
    });
  });

  it("falls back to a generic message when the body has none", async () => {
    mockAdapter({ status: 500, data: {} });
    await expect(apiClient("/test")).rejects.toThrow("API error: 500");
  });

  it("carries the HTTP status for a 429", async () => {
    mockAdapter({ status: 429, data: { message: "Too Many Requests" } });
    await expect(apiClient("/v1/businesses")).rejects.toMatchObject({ status: 429 });
  });

  it("maps a timeout to code 'timeout' with status 0", async () => {
    mockAdapter((config) => {
      throw new AxiosError("timeout of 20000ms exceeded", "ETIMEDOUT", config);
    });
    await expect(apiClient("/slow")).rejects.toMatchObject({ code: "timeout", status: 0 });
  });

  it("maps a browser abort (ECONNABORTED, e.g. navigating away) to 'cancelled', not a timeout", async () => {
    mockAdapter((config) => {
      throw new AxiosError("Request aborted", "ECONNABORTED", config);
    });
    await expect(apiClient("/left")).rejects.toMatchObject({ code: "cancelled", status: 0 });
  });

  it("times out reads but gives writes no client timeout (avoids duplicate submits)", async () => {
    const adapter = mockAdapter({ status: 200 });
    await apiClient("/v1/enroll", { method: "POST", body: "{}" });
    expect(sentConfig(adapter).timeout).toBe(0);
    expect(sentConfig(adapter).transitional?.clarifyTimeoutError).toBe(true);
  });

  it("joins a NestJS string[] message", async () => {
    mockAdapter({ status: 400, data: { message: ["a is required", "b must be a number"] } });
    await expect(apiClient("/test")).rejects.toThrow("a is required, b must be a number");
  });

  it("maps a non-transport failure (token getter throws) to code 'unknown'", async () => {
    setTokenGetter(async () => {
      throw new Error("Clerk not loaded");
    });
    mockAdapter({ status: 200 });
    await expect(apiClient("/test")).rejects.toMatchObject({
      code: "unknown",
      message: "Clerk not loaded",
    });
  });

  it("accepts header pairs and Headers instances", async () => {
    const adapter = mockAdapter({ status: 200 });
    await apiClient("/test", { headers: [["X-Idempotency-Key", "k1"]] });
    expect(sentHeader(adapter, "X-Idempotency-Key")).toBe("k1");

    const adapter2 = mockAdapter({ status: 200 });
    await apiClient("/test", { headers: new Headers({ "X-Idempotency-Key": "k2" }) });
    expect(sentHeader(adapter2, "X-Idempotency-Key")).toBe("k2");
  });

  it("maps a network failure to code 'network' with status 0", async () => {
    mockAdapter((config) => {
      throw new AxiosError("Network Error", "ERR_NETWORK", config);
    });
    await expect(apiClient("/down")).rejects.toMatchObject({ code: "network", status: 0 });
  });

  it("maps a cancelled request to code 'cancelled'", async () => {
    mockAdapter(() => {
      throw new CanceledError();
    });
    await expect(apiClient("/gone")).rejects.toMatchObject({ code: "cancelled", status: 0 });
  });

  it("surfaces a 401 as a typed ApiError (no global sign-out: onboarding returns 401 before provisioning)", async () => {
    mockAdapter({ status: 401, data: { message: "Caller not provisioned" } });
    await expect(apiClient("/v1/businesses")).rejects.toMatchObject({
      name: "ApiError",
      status: 401,
      message: "Caller not provisioned",
    });
  });
});

describe("shouldRetryQuery", () => {
  it("never retries a 4xx (429 rate limit) — backing off, not hammering", () => {
    expect(shouldRetryQuery(0, new ApiError("Too Many Requests", 429))).toBe(false);
    expect(shouldRetryQuery(0, new ApiError("Bad Request", 400))).toBe(false);
  });

  it("never retries a cancelled request or a non-transport failure", () => {
    expect(shouldRetryQuery(0, new ApiError("Request cancelled", 0, { code: "cancelled" }))).toBe(false);
    expect(shouldRetryQuery(0, new ApiError("Clerk not loaded", 0, { code: "unknown" }))).toBe(false);
  });

  it("retries server, timeout and network errors up to 2 times", () => {
    expect(shouldRetryQuery(0, new ApiError("Server", 500))).toBe(true);
    expect(shouldRetryQuery(1, new ApiError("Server", 503))).toBe(true);
    expect(shouldRetryQuery(2, new ApiError("Server", 500))).toBe(false);
    expect(shouldRetryQuery(0, new ApiError("Request timed out", 0, { code: "timeout" }))).toBe(true);
    expect(shouldRetryQuery(0, new Error("network down"))).toBe(true);
    expect(shouldRetryQuery(2, new Error("network down"))).toBe(false);
  });
});
