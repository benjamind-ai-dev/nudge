import { ConfigService } from "@nestjs/config";
import type { ProviderTokens } from "@nudge/connections-domain";
import { Env } from "../../../common/config/env.schema";
import { InvoiceDocumentError } from "../domain/invoice-document";
import { QuickbooksInvoiceDocumentProvider } from "./quickbooks-invoice-document.provider";

const configFor = (env: string) =>
  ({
    get: jest.fn((key: string) => (key === "QUICKBOOKS_ENVIRONMENT" ? env : "")),
  }) as unknown as ConfigService<Env, true>;

const tokens: ProviderTokens = {
  accessToken: "tok",
  refreshToken: "refresh",
  expiresAt: new Date(Date.now() + 3_600_000),
};

const pdfResponse = () =>
  new Response(Buffer.from("%PDF-1.4 body"), {
    status: 200,
    headers: { "content-type": "application/pdf" },
  });

describe("QuickbooksInvoiceDocumentProvider", () => {
  const fetchMock = jest.fn();
  const signal = new AbortController().signal;
  const args = { tokens, tenantId: "realm-1", externalId: "42", signal };

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  async function reasonOf(promise: Promise<unknown>) {
    const err = await promise.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InvoiceDocumentError);
    return err as InvoiceDocumentError;
  }

  it("requests the sandbox PDF endpoint with auth and pdf accept headers", async () => {
    fetchMock.mockResolvedValue(pdfResponse());
    const provider = new QuickbooksInvoiceDocumentProvider(configFor("sandbox"));

    const doc = await provider.fetchDocument(args);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      "https://sandbox-quickbooks.api.intuit.com/v3/company/realm-1/invoice/42/pdf?minorversion=73",
    );
    expect(init.headers).toEqual({ Authorization: "Bearer tok", Accept: "application/pdf" });
    expect(init.signal).toBe(signal);
    expect(doc.content.toString()).toBe("%PDF-1.4 body");
    expect(doc.contentType).toBe("application/pdf");
  });

  it("uses the production base url in production", async () => {
    fetchMock.mockResolvedValue(pdfResponse());
    await new QuickbooksInvoiceDocumentProvider(configFor("production")).fetchDocument(args);
    expect(fetchMock.mock.calls[0][0]).toMatch(/^https:\/\/quickbooks\.api\.intuit\.com\//);
  });

  it.each([
    [401, "auth"],
    [403, "auth"],
    [404, "not_found"],
    [400, "invalid_state"],
    [500, "provider_error"],
  ])("maps HTTP %i to %s", async (status, reason) => {
    fetchMock.mockResolvedValue(new Response("err", { status }));
    const err = await reasonOf(
      new QuickbooksInvoiceDocumentProvider(configFor("sandbox")).fetchDocument(args),
    );
    expect(err.reason).toBe(reason);
    expect(err.httpStatus).toBe(status);
  });

  it("maps 429 to rate_limited with retry-after in ms", async () => {
    fetchMock.mockResolvedValue(
      new Response("slow down", { status: 429, headers: { "retry-after": "2" } }),
    );
    const err = await reasonOf(
      new QuickbooksInvoiceDocumentProvider(configFor("sandbox")).fetchDocument(args),
    );
    expect(err.reason).toBe("rate_limited");
    expect(err.retryAfterMs).toBe(2000);
  });

  it("rejects a declared oversized body without reading it", async () => {
    const arrayBuffer = jest.fn();
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "application/pdf", "content-length": "20000000" }),
      arrayBuffer,
    });
    const err = await reasonOf(
      new QuickbooksInvoiceDocumentProvider(configFor("sandbox")).fetchDocument(args),
    );
    expect(err.reason).toBe("too_large");
    expect(arrayBuffer).not.toHaveBeenCalled();
  });

  it("maps an aborted request to timeout", async () => {
    fetchMock.mockRejectedValue(new DOMException("timed out", "TimeoutError"));
    const err = await reasonOf(
      new QuickbooksInvoiceDocumentProvider(configFor("sandbox")).fetchDocument(args),
    );
    expect(err.reason).toBe("timeout");
  });

  it("maps a network failure to provider_error", async () => {
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    const err = await reasonOf(
      new QuickbooksInvoiceDocumentProvider(configFor("sandbox")).fetchDocument(args),
    );
    expect(err.reason).toBe("provider_error");
  });
});
