import {
  buildInvoiceFilename,
  INVOICE_DOCUMENT_LIMITS,
  reasonFromHttpStatus,
  validateDocument,
  type RawInvoiceDocument,
} from "./invoice-document";

const pdf = (body = "%PDF-1.4 fake", contentType = "application/pdf"): RawInvoiceDocument => ({
  content: Buffer.from(body),
  contentType,
});

describe("reasonFromHttpStatus", () => {
  it.each([
    [401, "auth"],
    [403, "auth"],
    [429, "rate_limited"],
    [404, "not_found"],
    [400, "invalid_state"],
    [500, "provider_error"],
    [503, "provider_error"],
  ])("maps %i to %s", (status, reason) => {
    expect(reasonFromHttpStatus(status)).toBe(reason);
  });
});

describe("validateDocument", () => {
  it("accepts a real PDF", () => {
    expect(validateDocument(pdf())).toBeNull();
  });

  it("accepts a content type with parameters", () => {
    expect(validateDocument(pdf("%PDF-1.7", "application/pdf; charset=binary"))).toBeNull();
  });

  it("rejects an empty body", () => {
    expect(validateDocument(pdf(""))).toBe("bad_content");
  });

  it("rejects an HTML body labelled as PDF", () => {
    expect(validateDocument(pdf("<html>error</html>"))).toBe("bad_content");
  });

  it("rejects a PDF body with a JSON content type", () => {
    expect(validateDocument(pdf("%PDF-1.4", "application/json"))).toBe("bad_content");
  });

  it("rejects a document over the size limit", () => {
    const big = Buffer.alloc(INVOICE_DOCUMENT_LIMITS.maxBytes + 1);
    big.write("%PDF-");
    expect(validateDocument({ content: big, contentType: "application/pdf" })).toBe("too_large");
  });
});

describe("buildInvoiceFilename", () => {
  it("uses the invoice number with unsafe characters replaced", () => {
    expect(buildInvoiceFilename("INV/0042 a", "x")).toBe("Invoice-INV-0042-a.pdf");
  });

  it("falls back to the external id", () => {
    expect(buildInvoiceFilename(null, "abc-123")).toBe("Invoice-abc-123.pdf");
  });
});
