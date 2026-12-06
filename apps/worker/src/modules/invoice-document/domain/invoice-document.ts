import type { ProviderName, ProviderTokens } from "@nudge/connections-domain";

export type AttachmentStatus = "attached" | "failed" | "disabled" | "unsupported";

export type AttachmentFailureReason =
  | "no_connection"
  | "auth"
  | "rate_limited"
  | "not_found"
  | "invalid_state"
  | "timeout"
  | "provider_error"
  | "bad_content"
  | "too_large"
  | "resend_rejected";

export interface InvoiceDocumentFile {
  filename: string;
  contentType: string;
  content: Buffer;
}

export interface RawInvoiceDocument {
  content: Buffer;
  contentType: string;
  rateLimit?: { minuteRemaining?: number; dayRemaining?: number };
}

export interface InvoiceDocumentFetchArgs {
  tokens: ProviderTokens;
  tenantId: string;
  externalId: string;
  signal: AbortSignal;
}

export interface InvoiceDocumentProvider {
  readonly name: ProviderName;
  fetchDocument(args: InvoiceDocumentFetchArgs): Promise<RawInvoiceDocument>;
}

export const INVOICE_DOCUMENT_PROVIDERS = Symbol("INVOICE_DOCUMENT_PROVIDERS");
export type InvoiceDocumentProviderMap = Partial<Record<ProviderName, InvoiceDocumentProvider>>;

export class InvoiceDocumentError extends Error {
  constructor(
    readonly reason: AttachmentFailureReason,
    readonly httpStatus?: number,
    readonly retryAfterMs?: number,
  ) {
    super(`Invoice document fetch failed: ${reason}${httpStatus ? ` (HTTP ${httpStatus})` : ""}`);
    this.name = "InvoiceDocumentError";
  }
}

export const INVOICE_DOCUMENT_LIMITS = {
  attemptTimeoutMs: 8000,
  maxAttempts: 2,
  totalBudgetMs: 15000,
  maxRateLimitWaitMs: 3000,
  maxBytes: 10 * 1024 * 1024,
} as const;

export function reasonFromHttpStatus(status: number): AttachmentFailureReason {
  if (status === 401 || status === 403) return "auth";
  if (status === 429) return "rate_limited";
  if (status === 404) return "not_found";
  if (status === 400) return "invalid_state";
  return "provider_error";
}

const PDF_MAGIC = "%PDF-";

/** Returns null when the document is a usable PDF, otherwise the failure reason. */
export function validateDocument(raw: RawInvoiceDocument): AttachmentFailureReason | null {
  if (raw.content.length === 0) return "bad_content";
  if (raw.content.length > INVOICE_DOCUMENT_LIMITS.maxBytes) return "too_large";
  if (!raw.contentType.toLowerCase().includes("application/pdf")) return "bad_content";
  if (raw.content.subarray(0, PDF_MAGIC.length).toString("latin1") !== PDF_MAGIC) {
    return "bad_content";
  }
  return null;
}

export function buildInvoiceFilename(invoiceNumber: string | null, externalId: string): string {
  const base = (invoiceNumber?.trim() || externalId).replace(/[^A-Za-z0-9._-]/g, "-");
  return `Invoice-${base}.pdf`;
}
