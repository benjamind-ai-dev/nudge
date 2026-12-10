import { Logger } from "@nestjs/common";
import { UnrecoverableError } from "bullmq";
import type {
  Connection,
  ProviderName,
  ProviderTokens,
} from "@nudge/connections-domain";
import { SyncBusinessInvoicesUseCase } from "./sync-business-invoices.use-case";
import {
  AuthError,
  RateLimitError,
  type InvoiceSyncProvider,
  type InvoiceSyncProviderMap,
} from "../domain/invoice-sync.provider";
import type {
  CustomerRepository,
  InvoiceRepository,
  SequenceRunRepository,
  SyncConnectionReader,
} from "../domain/repositories";
import { nextBusinessHour } from "@nudge/shared";
import type {
  CanonicalCustomer,
  CanonicalInvoice,
  PriorInvoiceState,
} from "../domain/canonical-invoice";
import { deriveStatus, detectInvoiceTransition } from "../domain/canonical-invoice";

type RefreshTokenUseCaseLike = { execute: (id: string) => Promise<void> };

const NOW = new Date("2026-04-21T12:00:00Z");

const mkConnection = (over: Partial<Record<string, unknown>> = {}): Connection => {
  const tokens: ProviderTokens = {
    accessToken: "access",
    refreshToken: "refresh",
    expiresAt: new Date(NOW.getTime() + 60 * 60_000),
  };
  return {
    id: "conn-1",
    businessId: "biz-1",
    provider: "quickbooks" as ProviderName,
    status: "connected",
    externalTenantId: "realm-1",
    tokenExpiresAt: tokens.expiresAt,
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    syncCursor: null,
    ...over,
  } as unknown as Connection;
};

const mkInvoice = (over: Partial<CanonicalInvoice> = {}): CanonicalInvoice => ({
  externalId: "inv_1",
  invoiceNumber: "1001",
  reference: null,
  description: null,
  customerExternalId: "C1",
  amountCents: 10_000,
  amountPaidCents: 0,
  balanceDueCents: 10_000,
  currency: "USD",
  paymentLinkUrl: null,
  issuedDate: new Date("2026-04-01"),
  dueDate: new Date("2026-05-01"),
  lifecycle: "active",
  // Must be after the 90-day null-cursor fallback (NOW minus 90 days =
  // 2026-01-21) so cursor-advance tests actually advance.
  lastUpdatedAt: new Date("2026-04-05"),
  ...over,
});

const mkCustomer = (id = "C1"): CanonicalCustomer => ({
  externalId: id,
  companyName: "Acme",
  contactName: null,
  contactEmail: null,
  contactPhone: null,
});

const defaultApplyChangeResult = {
  invoiceId: "local-inv-1",
  stoppedSequenceRunIds: [] as string[],
};

describe("SyncBusinessInvoicesUseCase", () => {
  let provider: jest.Mocked<InvoiceSyncProvider>;
  let providers: InvoiceSyncProviderMap;
  let reader: jest.Mocked<SyncConnectionReader>;
  let invoiceRepo: jest.Mocked<InvoiceRepository>;
  let customerRepo: jest.Mocked<CustomerRepository>;
  let refresh: jest.Mocked<RefreshTokenUseCaseLike>;
  let runRepo: jest.Mocked<SequenceRunRepository>;
  let useCase: SyncBusinessInvoicesUseCase;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(NOW);

    provider = {
      name: "quickbooks",
      fetchPage: jest.fn(),
    } as unknown as jest.Mocked<InvoiceSyncProvider>;
    providers = { quickbooks: provider };
    reader = {
      findAllSyncable: jest.fn(),
      findById: jest.fn(),
      updateSyncCursor: jest.fn(),
      findSyncState: jest
        .fn()
        .mockResolvedValue({ syncedSinceConnect: true, businessTimezone: "UTC" }),
      markSynced: jest.fn().mockResolvedValue(undefined),
    } as unknown as jest.Mocked<SyncConnectionReader>;
    runRepo = {
      stopActiveRunsForInvoice: jest.fn(),
      rescheduleOverdueActiveRuns: jest.fn().mockResolvedValue(0),
    } as unknown as jest.Mocked<SequenceRunRepository>;
    invoiceRepo = {
      findPriorStatesByExternalIds: jest.fn().mockResolvedValue(new Map()),
      applyChange: jest.fn().mockResolvedValue(defaultApplyChangeResult),
      findLocalSnapshotForVoid: jest.fn().mockResolvedValue(null),
    } as unknown as jest.Mocked<InvoiceRepository>;
    customerRepo = {
      upsertMany: jest.fn().mockResolvedValue(undefined),
      reconcileAllTotalOutstanding: jest.fn().mockResolvedValue({ updatedCount: 0 }),
      existsByExternalId: jest.fn().mockResolvedValue(false),
    } as unknown as jest.Mocked<CustomerRepository>;
    refresh = { execute: jest.fn().mockResolvedValue(undefined) } as unknown as jest.Mocked<RefreshTokenUseCaseLike>;

    useCase = new SyncBusinessInvoicesUseCase(
      reader,
      providers,
      invoiceRepo,
      customerRepo,
      refresh as unknown as import("../../token-refresh/application/refresh-token.use-case").RefreshTokenUseCase,
      runRepo,
    );
  });

  afterEach(() => jest.useRealTimers());

  it("syncs a single page happy path: upserts customers → applyChange per invoice → cursor", async () => {
    reader.findById.mockResolvedValue(mkConnection());
    const inv = mkInvoice();
    provider.fetchPage.mockResolvedValueOnce({
      invoices: [inv],
      customers: [mkCustomer()],
      hasMore: false,
    });

    await useCase.execute("conn-1");

    expect(customerRepo.upsertMany).toHaveBeenCalledWith("biz-1", "quickbooks", [mkCustomer()]);
    expect(invoiceRepo.findPriorStatesByExternalIds).toHaveBeenCalledWith("biz-1", ["inv_1"]);
    expect(invoiceRepo.applyChange).toHaveBeenCalledTimes(1);
    expect(invoiceRepo.applyChange).toHaveBeenCalledWith("biz-1", {
      externalId: inv.externalId,
      customerExternalId: inv.customerExternalId,
      invoice: inv,
      newStatus: deriveStatus(inv, NOW),
      transition: detectInvoiceTransition(undefined, inv, NOW),
      provider: "quickbooks",
      lastSyncedAt: NOW,
    });
    expect(reader.updateSyncCursor).toHaveBeenCalledWith(
      "conn-1",
      new Date("2026-04-05"),
    );
  });

  it("paginates: continues with offset += page.invoices.length while hasMore", async () => {
    reader.findById.mockResolvedValue(mkConnection());
    const a = mkInvoice({ externalId: "a" });
    const b = mkInvoice({
      externalId: "b",
      lastUpdatedAt: new Date("2026-04-06"),
    });
    provider.fetchPage
      .mockResolvedValueOnce({
        invoices: [a],
        customers: [mkCustomer()],
        hasMore: true,
      })
      .mockResolvedValueOnce({
        invoices: [b],
        customers: [mkCustomer()],
        hasMore: false,
      });

    await useCase.execute("conn-1");

    expect(provider.fetchPage).toHaveBeenCalledTimes(2);
    expect(provider.fetchPage.mock.calls[0][0].offset).toBe(0);
    expect(provider.fetchPage.mock.calls[1][0].offset).toBe(1);
    expect(invoiceRepo.applyChange).toHaveBeenCalledTimes(2);
    expect(reader.updateSyncCursor).toHaveBeenCalledWith(
      "conn-1",
      new Date("2026-04-06"),
    );
  });

  it("uses 'now - 90 days' when syncCursor is null (first sync)", async () => {
    reader.findById.mockResolvedValue(mkConnection({ syncCursor: null }));
    provider.fetchPage.mockResolvedValueOnce({
      invoices: [],
      customers: [],
      hasMore: false,
    });

    await useCase.execute("conn-1");

    const expected = new Date(NOW.getTime() - 90 * 24 * 60 * 60_000);
    expect(provider.fetchPage.mock.calls[0][0].cursor.toISOString()).toBe(
      expected.toISOString(),
    );
  });

  it("pre-flight refreshes when tokenExpiresAt is within 5 min of now", async () => {
    const soon = new Date(NOW.getTime() + 2 * 60_000);
    reader.findById
      .mockResolvedValueOnce(mkConnection({ tokenExpiresAt: soon }))
      .mockResolvedValueOnce(mkConnection({ tokenExpiresAt: new Date(NOW.getTime() + 60 * 60_000) }));
    provider.fetchPage.mockResolvedValueOnce({ invoices: [], customers: [], hasMore: false });

    await useCase.execute("conn-1");

    expect(refresh.execute).toHaveBeenCalledWith("conn-1");
  });

  it("on AuthError: refreshes, reloads, retries page once → succeeds", async () => {
    reader.findById.mockResolvedValue(mkConnection()); // initial load + after refresh
    const inv = mkInvoice();
    provider.fetchPage
      .mockRejectedValueOnce(new AuthError())
      .mockResolvedValueOnce({
        invoices: [inv],
        customers: [mkCustomer()],
        hasMore: false,
      });

    await useCase.execute("conn-1");
    expect(refresh.execute).toHaveBeenCalledTimes(1);
    expect(provider.fetchPage).toHaveBeenCalledTimes(2);
    expect(invoiceRepo.applyChange).toHaveBeenCalledTimes(1);
  });

  it("on AuthError + refresh leaves connection status != 'connected': throws UnrecoverableError", async () => {
    reader.findById
      .mockResolvedValueOnce(mkConnection())
      .mockResolvedValueOnce(mkConnection({ status: "revoked" }));
    provider.fetchPage.mockRejectedValueOnce(new AuthError());

    await expect(useCase.execute("conn-1")).rejects.toBeInstanceOf(
      UnrecoverableError,
    );
  });

  it("on RateLimitError: sleeps then retries same page with same offset", async () => {
    reader.findById.mockResolvedValue(mkConnection());
    provider.fetchPage
      .mockRejectedValueOnce(new RateLimitError(1_000))
      .mockResolvedValueOnce({ invoices: [], customers: [], hasMore: false });

    const p = useCase.execute("conn-1");
    await jest.advanceTimersByTimeAsync(1_000);
    await p;

    expect(provider.fetchPage).toHaveBeenCalledTimes(2);
    expect(provider.fetchPage.mock.calls[1][0].offset).toBe(0);
  });

  it("fully_paid transition: logs invoice_payment_detected with stoppedSequenceRunIds", async () => {
    const logSpy = jest.spyOn(Logger.prototype, "log").mockImplementation(() => {});

    reader.findById.mockResolvedValue(mkConnection());
    const prior: PriorInvoiceState = { status: "overdue", balanceDueCents: 10_000 };
    invoiceRepo.findPriorStatesByExternalIds.mockResolvedValue(
      new Map<string, PriorInvoiceState>([["inv_1", prior]]),
    );
    const inv = mkInvoice({ balanceDueCents: 0, amountPaidCents: 10_000 });
    invoiceRepo.applyChange.mockResolvedValueOnce({
      invoiceId: "inv-db-1",
      stoppedSequenceRunIds: ["run-1"],
    });

    provider.fetchPage.mockResolvedValueOnce({
      invoices: [inv],
      customers: [mkCustomer()],
      hasMore: false,
    });

    await useCase.execute("conn-1");

    const expectedTransition = detectInvoiceTransition(prior, inv, NOW);
    expect(expectedTransition.kind).toBe("fully_paid");

    expect(invoiceRepo.applyChange).toHaveBeenCalledWith(
      "biz-1",
      expect.objectContaining({
        transition: expectedTransition,
        newStatus: "paid",
      }),
    );

    expect(logSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "invoice_payment_detected",
        businessId: "biz-1",
        invoiceId: "inv-db-1",
        externalId: "inv_1",
        invoiceNumber: "1001",
        priorBalance: 10_000,
        amountPaid: 10_000,
        stoppedSequenceRunIds: ["run-1"],
      }),
    );

    logSpy.mockRestore();
  });

  it("prior paid: transition is no_change — applyChange still runs with no_change", async () => {
    reader.findById.mockResolvedValue(mkConnection());
    const prior: PriorInvoiceState = { status: "paid", balanceDueCents: 0 };
    invoiceRepo.findPriorStatesByExternalIds.mockResolvedValue(
      new Map<string, PriorInvoiceState>([["inv_1", prior]]),
    );
    const inv = mkInvoice({ balanceDueCents: 0, amountPaidCents: 10_000 });
    provider.fetchPage.mockResolvedValueOnce({
      invoices: [inv],
      customers: [mkCustomer()],
      hasMore: false,
    });

    await useCase.execute("conn-1");

    expect(invoiceRepo.applyChange).toHaveBeenCalledWith("biz-1", {
      externalId: inv.externalId,
      customerExternalId: inv.customerExternalId,
      invoice: inv,
      newStatus: deriveStatus(inv, NOW),
      transition: { kind: "no_change" },
      provider: "quickbooks",
      lastSyncedAt: NOW,
    });
  });

  it("voided transition: logs invoice_voided with stoppedSequenceRunIds", async () => {
    const logSpy = jest.spyOn(Logger.prototype, "log").mockImplementation(() => {});

    reader.findById.mockResolvedValue(mkConnection());
    const prior: PriorInvoiceState = { status: "open", balanceDueCents: 10_000 };
    invoiceRepo.findPriorStatesByExternalIds.mockResolvedValue(
      new Map<string, PriorInvoiceState>([["inv_1", prior]]),
    );
    const inv = mkInvoice({
      lifecycle: "voided",
      balanceDueCents: 0,
      amountPaidCents: 0,
    });
    invoiceRepo.applyChange.mockResolvedValueOnce({
      invoiceId: "inv-db-void",
      stoppedSequenceRunIds: ["run-void-1"],
    });

    provider.fetchPage.mockResolvedValueOnce({
      invoices: [inv],
      customers: [mkCustomer()],
      hasMore: false,
    });

    await useCase.execute("conn-1");

    const expectedTransition = detectInvoiceTransition(prior, inv, NOW);
    expect(expectedTransition.kind).toBe("voided");

    expect(logSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "invoice_voided",
        businessId: "biz-1",
        invoiceId: "inv-db-void",
        externalId: "inv_1",
        priorStatus: "open",
        priorBalance: 10_000,
        stoppedSequenceRunIds: ["run-void-1"],
      }),
    );

    logSpy.mockRestore();
  });

  it("continues processing remaining invoices when applyChange throws on one", async () => {
    const logSpy = jest.spyOn(Logger.prototype, "error").mockImplementation(() => {});

    reader.findById.mockResolvedValue(mkConnection());
    const first = mkInvoice({
      externalId: "inv_bad",
      invoiceNumber: "BAD",
      lastUpdatedAt: new Date("2026-04-05"),
    });
    const second = mkInvoice({
      externalId: "inv_ok",
      invoiceNumber: "OK",
      lastUpdatedAt: new Date("2026-04-10"),
    });
    invoiceRepo.findPriorStatesByExternalIds.mockResolvedValue(
      new Map<string, PriorInvoiceState>([
        ["inv_bad", { status: "open", balanceDueCents: 10_000 }],
        ["inv_ok", { status: "open", balanceDueCents: 10_000 }],
      ]),
    );
    invoiceRepo.applyChange
      .mockRejectedValueOnce(new Error("orphan customer"))
      .mockResolvedValueOnce(defaultApplyChangeResult);

    provider.fetchPage.mockResolvedValueOnce({
      invoices: [first, second],
      customers: [mkCustomer()],
      hasMore: false,
    });

    await expect(useCase.execute("conn-1")).resolves.toBeUndefined();

    expect(invoiceRepo.applyChange).toHaveBeenCalledTimes(2);
    expect(logSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        event: "invoice_apply_failed",
        businessId: "biz-1",
        externalId: "inv_bad",
        invoiceNumber: "BAD",
        customerExternalId: "C1",
        error: "orphan customer",
      }),
    );
    // The cursor stays just below the failed row (provider queries are
    // strictly `> cursor`), so the next delta sync re-pulls and retries it,
    // even though a later row succeeded. Otherwise a paid invoice whose apply
    // failed would never be re-checked and its follow-ups would resume.
    expect(reader.updateSyncCursor).toHaveBeenCalledWith(
      "conn-1",
      new Date(new Date("2026-04-05").getTime() - 1),
    );

    logSpy.mockRestore();
  });

  it("breaks the loop when provider returns empty page with hasMore=true (defensive guard)", async () => {
    reader.findById.mockResolvedValue(mkConnection());
    provider.fetchPage.mockResolvedValueOnce({
      invoices: [],
      customers: [],
      hasMore: true,
    });

    await useCase.execute("conn-1");

    expect(provider.fetchPage).toHaveBeenCalledTimes(1);
    expect(invoiceRepo.applyChange).not.toHaveBeenCalled();
    expect(reader.updateSyncCursor).not.toHaveBeenCalled();
  });

  describe("after sync (LR-07: resume held follow-ups safely after reconnect)", () => {
    const onePage = () =>
      provider.fetchPage.mockResolvedValueOnce({
        invoices: [mkInvoice()],
        customers: [mkCustomer()],
        hasMore: false,
      });

    it("marks the connection synced after a successful sync", async () => {
      reader.findById.mockResolvedValue(mkConnection());
      onePage();

      await useCase.execute("conn-1");

      expect(reader.markSynced).toHaveBeenCalledTimes(1);
      expect(reader.markSynced).toHaveBeenCalledWith("biz-1", "conn-1", NOW);
    });

    it("does not mark synced when the sync throws", async () => {
      reader.findById.mockResolvedValue(mkConnection());
      provider.fetchPage.mockRejectedValueOnce(new Error("provider down"));

      await expect(useCase.execute("conn-1")).rejects.toThrow("provider down");

      expect(reader.markSynced).not.toHaveBeenCalled();
      expect(runRepo.rescheduleOverdueActiveRuns).not.toHaveBeenCalled();
    });

    it("on first sync since connect, reschedules overdue runs to the next business hour", async () => {
      reader.findById.mockResolvedValue(mkConnection());
      reader.findSyncState.mockResolvedValue({
        syncedSinceConnect: false,
        businessTimezone: "America/New_York",
      });
      onePage();

      await useCase.execute("conn-1");

      expect(reader.findSyncState).toHaveBeenCalledWith("biz-1", "conn-1");
      expect(runRepo.rescheduleOverdueActiveRuns).toHaveBeenCalledWith(
        "biz-1",
        "quickbooks",
        NOW,
        nextBusinessHour(NOW, "America/New_York"),
      );
    });

    it("reschedules held runs before marking the connection synced", async () => {
      reader.findById.mockResolvedValue(mkConnection());
      reader.findSyncState.mockResolvedValue({
        syncedSinceConnect: false,
        businessTimezone: "UTC",
      });
      onePage();

      await useCase.execute("conn-1");

      const rescheduledAt = runRepo.rescheduleOverdueActiveRuns.mock.invocationCallOrder[0];
      const markedAt = reader.markSynced.mock.invocationCallOrder[0];
      expect(rescheduledAt).toBeLessThan(markedAt);
    });

    it("keeps sends held when rescheduling fails (does not mark synced)", async () => {
      reader.findById.mockResolvedValue(mkConnection());
      reader.findSyncState.mockResolvedValue({
        syncedSinceConnect: false,
        businessTimezone: "UTC",
      });
      runRepo.rescheduleOverdueActiveRuns.mockRejectedValueOnce(new Error("db timeout"));
      onePage();

      await expect(useCase.execute("conn-1")).rejects.toThrow("db timeout");

      expect(reader.markSynced).not.toHaveBeenCalled();
    });

    it("does not reschedule on later syncs", async () => {
      reader.findById.mockResolvedValue(mkConnection());
      onePage();

      await useCase.execute("conn-1");

      expect(reader.markSynced).toHaveBeenCalled();
      expect(runRepo.rescheduleOverdueActiveRuns).not.toHaveBeenCalled();
    });
  });
});
