import { Logger } from "@nestjs/common";
import type { Connection } from "@nudge/connections-domain";
import type { SyncConnectionReader } from "../../invoice-sync/domain/repositories";
import type { RefreshTokenUseCase } from "../../token-refresh/application/refresh-token.use-case";
import {
  InvoiceDocumentError,
  type InvoiceDocumentProvider,
  type RawInvoiceDocument,
} from "../domain/invoice-document";
import {
  FetchInvoiceDocumentUseCase,
  type FetchInvoiceDocumentInput,
} from "./fetch-invoice-document.use-case";

const HOUR = 3_600_000;

const makeConnection = (overrides: Partial<Record<keyof Connection, unknown>> = {}) =>
  ({
    id: "conn-1",
    businessId: "biz-1",
    provider: "quickbooks",
    status: "connected",
    accessToken: "secret-access-token",
    refreshToken: "secret-refresh-token",
    tokenExpiresAt: new Date(Date.now() + HOUR),
    externalTenantId: "realm-1",
    ...overrides,
  }) as unknown as Connection;

const makeInput = (overrides: Partial<FetchInvoiceDocumentInput> = {}): FetchInvoiceDocumentInput => ({
  businessId: "biz-1",
  invoiceId: "inv-1",
  connectionId: "conn-1",
  provider: "quickbooks",
  externalId: "42",
  invoiceNumber: "INV-001",
  ...overrides,
});

const pdf = (body = "%PDF-1.4 doc"): RawInvoiceDocument => ({
  content: Buffer.from(body),
  contentType: "application/pdf",
});

describe("FetchInvoiceDocumentUseCase", () => {
  let fetchDocument: jest.Mock;
  let findById: jest.Mock;
  let refresh: jest.Mock;
  let useCase: FetchInvoiceDocumentUseCase;

  beforeEach(() => {
    fetchDocument = jest.fn();
    findById = jest.fn().mockResolvedValue(makeConnection());
    refresh = jest.fn().mockResolvedValue(undefined);
    const provider: InvoiceDocumentProvider = { name: "quickbooks", fetchDocument };
    useCase = new FetchInvoiceDocumentUseCase(
      { quickbooks: provider },
      { findById } as unknown as SyncConnectionReader,
      { execute: refresh } as unknown as RefreshTokenUseCase,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  it("returns the attached document with a filename built from the invoice number", async () => {
    fetchDocument.mockResolvedValue(pdf());

    const outcome = await useCase.execute(makeInput());

    expect(outcome.status).toBe("attached");
    if (outcome.status !== "attached") throw new Error("unreachable");
    expect(outcome.file.filename).toBe("Invoice-INV-001.pdf");
    expect(outcome.file.contentType).toBe("application/pdf");
    expect(outcome.bytes).toBe(Buffer.from("%PDF-1.4 doc").length);
    expect(fetchDocument).toHaveBeenCalledTimes(1);
    expect(fetchDocument.mock.calls[0][0]).toMatchObject({ tenantId: "realm-1", externalId: "42" });
  });

  it("returns unsupported for a provider with no document provider, without touching the connection", async () => {
    const outcome = await useCase.execute(makeInput({ provider: "netsuite" }));
    expect(outcome).toMatchObject({ status: "unsupported", reason: null });
    expect(findById).not.toHaveBeenCalled();
  });

  it("returns no_connection when the invoice has no connection", async () => {
    const outcome = await useCase.execute(makeInput({ connectionId: null }));
    expect(outcome).toMatchObject({ status: "failed", reason: "no_connection" });
  });

  it.each([
    ["belongs to another business", { businessId: "biz-OTHER" }],
    ["is disconnected", { status: "disconnected" }],
    ["is for a different provider", { provider: "xero" }],
  ])("returns no_connection and never calls the ERP when the connection %s", async (_label, overrides) => {
    findById.mockResolvedValue(makeConnection(overrides));
    const outcome = await useCase.execute(makeInput());
    expect(outcome).toMatchObject({ status: "failed", reason: "no_connection" });
    expect(fetchDocument).not.toHaveBeenCalled();
  });

  it("refreshes an expiring token before calling the ERP", async () => {
    findById
      .mockResolvedValueOnce(makeConnection({ tokenExpiresAt: new Date(Date.now() + 60_000) }))
      .mockResolvedValueOnce(makeConnection({ accessToken: "fresh" }));
    fetchDocument.mockResolvedValue(pdf());

    await useCase.execute(makeInput());

    expect(refresh).toHaveBeenCalledWith("conn-1");
    expect(fetchDocument.mock.calls[0][0].tokens.accessToken).toBe("fresh");
  });

  it("refreshes and retries once after a 401", async () => {
    findById
      .mockResolvedValueOnce(makeConnection())
      .mockResolvedValueOnce(makeConnection({ accessToken: "fresh" }));
    fetchDocument
      .mockRejectedValueOnce(new InvoiceDocumentError("auth", 401))
      .mockResolvedValueOnce(pdf());

    const outcome = await useCase.execute(makeInput());

    expect(refresh).toHaveBeenCalledTimes(1);
    expect(fetchDocument.mock.calls[1][0].tokens.accessToken).toBe("fresh");
    expect(outcome.status).toBe("attached");
  });

  it("fails with auth after two 401s", async () => {
    findById
      .mockResolvedValueOnce(makeConnection())
      .mockResolvedValueOnce(makeConnection({ accessToken: "fresh" }));
    fetchDocument.mockRejectedValue(new InvoiceDocumentError("auth", 401));
    const outcome = await useCase.execute(makeInput());
    expect(outcome).toMatchObject({ status: "failed", reason: "auth" });
    expect(fetchDocument).toHaveBeenCalledTimes(2);
  });

  it("does not retry when the refresh was skipped and the token is unchanged", async () => {
    fetchDocument.mockRejectedValue(new InvoiceDocumentError("auth", 401));
    const outcome = await useCase.execute(makeInput());
    expect(outcome).toMatchObject({ status: "failed", reason: "auth" });
    expect(fetchDocument).toHaveBeenCalledTimes(1);
  });

  it("does not refresh on a 403 (permission problem, not a stale token)", async () => {
    fetchDocument.mockRejectedValue(new InvoiceDocumentError("auth", 403));
    const outcome = await useCase.execute(makeInput());
    expect(outcome).toMatchObject({ status: "failed", reason: "auth" });
    expect(refresh).not.toHaveBeenCalled();
    expect(fetchDocument).toHaveBeenCalledTimes(1);
  });

  it("returns no_connection when the connection has no tenant id", async () => {
    findById.mockResolvedValue(makeConnection({ externalTenantId: "" }));
    const outcome = await useCase.execute(makeInput());
    expect(outcome).toMatchObject({ status: "failed", reason: "no_connection" });
    expect(fetchDocument).not.toHaveBeenCalled();
  });

  it("does not start another attempt once a slow refresh has used up the budget", async () => {
    jest.useFakeTimers();
    findById
      .mockResolvedValueOnce(makeConnection())
      .mockResolvedValueOnce(makeConnection({ accessToken: "fresh" }));
    fetchDocument.mockRejectedValueOnce(new InvoiceDocumentError("auth", 401));
    refresh.mockImplementation(async () => {
      jest.setSystemTime(Date.now() + 20_000);
    });

    const outcome = await useCase.execute(makeInput());

    expect(outcome).toMatchObject({ status: "failed", reason: "auth" });
    expect(fetchDocument).toHaveBeenCalledTimes(1);
  });

  it("gives the first attempt the full 8s timeout", async () => {
    const timeout = jest.spyOn(AbortSignal, "timeout");
    fetchDocument.mockResolvedValue(pdf());
    await useCase.execute(makeInput());
    expect(timeout).toHaveBeenCalledWith(8000);
  });

  it("fails with auth when the refresh itself throws", async () => {
    fetchDocument.mockRejectedValue(new InvoiceDocumentError("auth", 401));
    refresh.mockRejectedValue(new Error("refresh failed"));
    const outcome = await useCase.execute(makeInput());
    expect(outcome).toMatchObject({ status: "failed", reason: "auth" });
    expect(fetchDocument).toHaveBeenCalledTimes(1);
  });

  it("waits at most 3s on a rate limit before retrying", async () => {
    jest.useFakeTimers();
    fetchDocument
      .mockRejectedValueOnce(new InvoiceDocumentError("rate_limited", 429, 10_000))
      .mockResolvedValueOnce(pdf());

    const promise = useCase.execute(makeInput());
    await jest.advanceTimersByTimeAsync(2_999);
    expect(fetchDocument).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);

    expect((await promise).status).toBe("attached");
    expect(fetchDocument).toHaveBeenCalledTimes(2);
  });

  it("retries once after a timeout", async () => {
    fetchDocument
      .mockRejectedValueOnce(new InvoiceDocumentError("timeout"))
      .mockResolvedValueOnce(pdf());
    expect((await useCase.execute(makeInput())).status).toBe("attached");
  });

  it("does not retry not_found", async () => {
    fetchDocument.mockRejectedValue(new InvoiceDocumentError("not_found", 404));
    const outcome = await useCase.execute(makeInput());
    expect(outcome).toMatchObject({ status: "failed", reason: "not_found" });
    expect(fetchDocument).toHaveBeenCalledTimes(1);
  });

  it("rejects an HTML body returned as a 200", async () => {
    fetchDocument.mockResolvedValue({ content: Buffer.from("<html>"), contentType: "text/html" });
    const outcome = await useCase.execute(makeInput());
    expect(outcome).toMatchObject({ status: "failed", reason: "bad_content" });
  });

  it("never throws when the connection reader throws", async () => {
    findById.mockRejectedValue(new Error("db down"));
    const outcome = await useCase.execute(makeInput());
    expect(outcome).toMatchObject({ status: "failed", reason: "provider_error" });
  });

  it("never logs tokens or document bytes", async () => {
    const log = jest.spyOn(Logger.prototype, "log").mockImplementation();
    const warn = jest.spyOn(Logger.prototype, "warn").mockImplementation();
    fetchDocument
      .mockRejectedValueOnce(new InvoiceDocumentError("timeout"))
      .mockResolvedValueOnce(pdf("%PDF-1.4 SECRET-PDF-BODY"));

    await useCase.execute(makeInput());

    const logged = JSON.stringify([...log.mock.calls, ...warn.mock.calls]);
    expect(logged).toContain("invoice_document_fetch");
    expect(logged).not.toContain("secret-access-token");
    expect(logged).not.toContain("SECRET-PDF-BODY");
  });
});
