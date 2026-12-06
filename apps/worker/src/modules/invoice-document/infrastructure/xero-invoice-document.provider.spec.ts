import type { ProviderTokens } from "@nudge/connections-domain";
import { InvoiceDocumentError } from "../domain/invoice-document";
import { XeroInvoiceDocumentProvider } from "./xero-invoice-document.provider";

const tokens: ProviderTokens = {
  accessToken: "tok",
  refreshToken: "refresh",
  expiresAt: new Date(Date.now() + 3_600_000),
};

describe("XeroInvoiceDocumentProvider", () => {
  const fetchMock = jest.fn();
  const signal = new AbortController().signal;
  const args = { tokens, tenantId: "tenant-1", externalId: "inv-uuid", signal };
  const provider = new XeroInvoiceDocumentProvider();

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  it("requests the invoice as PDF with the tenant header and reports rate-limit headroom", async () => {
    fetchMock.mockResolvedValue(
      new Response(Buffer.from("%PDF-1.4 xero"), {
        status: 200,
        headers: {
          "content-type": "application/pdf",
          "x-minlimit-remaining": "55",
          "x-daylimit-remaining": "4900",
        },
      }),
    );

    const doc = await provider.fetchDocument(args);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.xero.com/api.xro/2.0/Invoices/inv-uuid");
    expect(init.headers).toEqual({
      Authorization: "Bearer tok",
      "xero-tenant-id": "tenant-1",
      Accept: "application/pdf",
    });
    expect(doc.content.toString()).toBe("%PDF-1.4 xero");
    expect(doc.rateLimit).toEqual({ minuteRemaining: 55, dayRemaining: 4900 });
  });

  it("omits rateLimit when Xero sends no limit headers", async () => {
    fetchMock.mockResolvedValue(
      new Response(Buffer.from("%PDF-1.4"), { headers: { "content-type": "application/pdf" } }),
    );
    expect((await provider.fetchDocument(args)).rateLimit).toBeUndefined();
  });

  it.each([
    [400, "invalid_state"],
    [401, "auth"],
    [404, "not_found"],
    [429, "rate_limited"],
    [503, "provider_error"],
  ])("maps HTTP %i to %s", async (status, reason) => {
    fetchMock.mockResolvedValue(new Response("err", { status }));
    const err = await provider.fetchDocument(args).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InvoiceDocumentError);
    expect((err as InvoiceDocumentError).reason).toBe(reason);
  });
});
