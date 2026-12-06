import { Inject, Injectable, Logger } from "@nestjs/common";
import type { Connection, ProviderName } from "@nudge/connections-domain";
import {
  SYNC_CONNECTION_READER,
  type SyncConnectionReader,
} from "../../invoice-sync/domain/repositories";
import { RefreshTokenUseCase } from "../../token-refresh/application/refresh-token.use-case";
import {
  type AttachmentFailureReason,
  buildInvoiceFilename,
  INVOICE_DOCUMENT_LIMITS,
  INVOICE_DOCUMENT_PROVIDERS,
  InvoiceDocumentError,
  type InvoiceDocumentFile,
  type InvoiceDocumentProvider,
  type InvoiceDocumentProviderMap,
  validateDocument,
} from "../domain/invoice-document";

const PRE_FLIGHT_REFRESH_WINDOW_MS = 5 * 60_000;
// Don't start an attempt with less time than this left in the budget.
const MIN_ATTEMPT_MS = 1_000;
const RETRYABLE: ReadonlySet<AttachmentFailureReason> = new Set([
  "rate_limited",
  "timeout",
  "provider_error",
]);

export interface FetchInvoiceDocumentInput {
  businessId: string;
  invoiceId: string;
  connectionId: string | null;
  provider: string;
  externalId: string;
  invoiceNumber: string | null;
}

export type InvoiceDocumentOutcome =
  | { status: "attached"; file: InvoiceDocumentFile; bytes: number; fetchMs: number }
  | { status: "failed" | "unsupported"; reason: AttachmentFailureReason | null; fetchMs: number };

/**
 * Fetches the invoice document from the business's ERP. Never throws:
 * every failure becomes an outcome so the reminder email still goes out.
 */
@Injectable()
export class FetchInvoiceDocumentUseCase {
  private readonly logger = new Logger(FetchInvoiceDocumentUseCase.name);

  constructor(
    @Inject(INVOICE_DOCUMENT_PROVIDERS) private readonly providers: InvoiceDocumentProviderMap,
    @Inject(SYNC_CONNECTION_READER) private readonly connections: SyncConnectionReader,
    private readonly refreshTokens: RefreshTokenUseCase,
  ) {}

  async execute(input: FetchInvoiceDocumentInput): Promise<InvoiceDocumentOutcome> {
    const startedAt = Date.now();
    const elapsed = () => Date.now() - startedAt;
    const fail = (reason: AttachmentFailureReason): InvoiceDocumentOutcome => ({
      status: "failed",
      reason,
      fetchMs: elapsed(),
    });

    const provider = this.providers[input.provider as ProviderName];
    if (!provider) return { status: "unsupported", reason: null, fetchMs: elapsed() };
    if (!input.connectionId) return fail("no_connection");

    try {
      let conn = await this.loadUsable(input.connectionId, input);
      if (!conn) return fail("no_connection");

      if (conn.tokenExpiresAt.getTime() - Date.now() <= PRE_FLIGHT_REFRESH_WINDOW_MS) {
        conn = await this.refresh(conn.id ?? input.connectionId, input);
        if (!conn) return fail("auth");
      }

      let lastReason: AttachmentFailureReason = "timeout";
      for (let attempt = 1; ; attempt++) {
        // Every attempt (including after a token refresh) shares one total
        // budget, so a slow ERP or refresh can't hold the send job past it.
        const remainingMs = INVOICE_DOCUMENT_LIMITS.totalBudgetMs - elapsed();
        if (remainingMs < MIN_ATTEMPT_MS) return fail(attempt === 1 ? "timeout" : lastReason);
        const timeoutMs = Math.min(INVOICE_DOCUMENT_LIMITS.attemptTimeoutMs, remainingMs);

        const result = await this.attempt(provider, conn, input, attempt, timeoutMs);
        if (!(result instanceof InvoiceDocumentError)) {
          const invalid = validateDocument(result);
          if (invalid) return fail(invalid);
          return {
            status: "attached",
            file: {
              filename: buildInvoiceFilename(input.invoiceNumber, input.externalId),
              contentType: "application/pdf",
              content: result.content,
            },
            bytes: result.content.length,
            fetchMs: elapsed(),
          };
        }

        const { reason } = result;
        lastReason = reason;
        // Only a 401 means the token is stale; a 403 is a permission problem
        // that a refresh (and token rotation) can't fix.
        const refreshable = reason === "auth" && result.httpStatus === 401;
        const canRetry = refreshable || RETRYABLE.has(reason);
        if (!canRetry || attempt >= INVOICE_DOCUMENT_LIMITS.maxAttempts) return fail(reason);

        if (refreshable) {
          const previousToken = conn.accessToken;
          conn = await this.refresh(conn.id ?? input.connectionId, input);
          // A skipped refresh (another worker holds the lock) leaves the old
          // token in place; retrying with it would just 401 again.
          if (!conn || conn.accessToken === previousToken) return fail("auth");
          continue;
        }

        const waitMs =
          reason === "rate_limited"
            ? Math.min(
                result.retryAfterMs ?? INVOICE_DOCUMENT_LIMITS.maxRateLimitWaitMs,
                INVOICE_DOCUMENT_LIMITS.maxRateLimitWaitMs,
              )
            : 0;
        if (elapsed() + waitMs + MIN_ATTEMPT_MS > INVOICE_DOCUMENT_LIMITS.totalBudgetMs) {
          return fail(reason);
        }
        // Bounded in-job backoff (≤3s) inside one send, not job scheduling;
        // same pattern as invoice sync's rate-limit pause.
        if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));
      }
    } catch {
      return fail("provider_error");
    }
  }

  private async attempt(
    provider: InvoiceDocumentProvider,
    conn: Connection,
    input: FetchInvoiceDocumentInput,
    attempt: number,
    timeoutMs: number,
  ) {
    const started = Date.now();
    try {
      const raw = await provider.fetchDocument({
        tokens: {
          accessToken: conn.accessToken,
          refreshToken: conn.refreshToken,
          expiresAt: conn.tokenExpiresAt,
        },
        tenantId: conn.externalTenantId,
        externalId: input.externalId,
        signal: AbortSignal.timeout(timeoutMs),
      });
      this.logger.log({
        msg: "Invoice document fetched",
        event: "invoice_document_fetch",
        businessId: input.businessId,
        invoiceId: input.invoiceId,
        provider: provider.name,
        attempt,
        outcome: "ok",
        durationMs: Date.now() - started,
        bytes: raw.content.length,
        ...(raw.rateLimit && { rateLimit: raw.rateLimit }),
      });
      return raw;
    } catch (err) {
      const error =
        err instanceof InvoiceDocumentError ? err : new InvoiceDocumentError("provider_error");
      this.logger.warn({
        msg: "Invoice document fetch failed",
        event: "invoice_document_fetch",
        businessId: input.businessId,
        invoiceId: input.invoiceId,
        provider: provider.name,
        attempt,
        outcome: "error",
        reason: error.reason,
        httpStatus: error.httpStatus,
        durationMs: Date.now() - started,
      });
      return error;
    }
  }

  private async loadUsable(
    connectionId: string,
    input: FetchInvoiceDocumentInput,
  ): Promise<Connection | null> {
    const conn = await this.connections.findById(connectionId);
    if (!conn) return null;
    if (conn.businessId !== input.businessId) return null;
    if (conn.provider !== input.provider) return null;
    if (conn.status !== "connected") return null;
    // A missing realm/tenant id would build a malformed ERP URL.
    if (!conn.externalTenantId) return null;
    return conn;
  }

  private async refresh(
    connectionId: string,
    input: FetchInvoiceDocumentInput,
  ): Promise<Connection | null> {
    try {
      await this.refreshTokens.execute(connectionId);
    } catch {
      return null;
    }
    return this.loadUsable(connectionId, input);
  }
}
