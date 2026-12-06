import {
  INVOICE_DOCUMENT_LIMITS,
  InvoiceDocumentError,
  reasonFromHttpStatus,
} from "../domain/invoice-document";

const DEFAULT_RETRY_AFTER_MS = 30_000;

export interface FetchedPdf {
  content: Buffer;
  contentType: string;
  headers: Headers;
}

/**
 * GETs a document and maps every failure to an InvoiceDocumentError.
 * The response body is only read on success — ERP error bodies can carry
 * customer PII and must never reach logs.
 */
export async function fetchPdf(
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal,
): Promise<FetchedPdf> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: "GET",
      headers: { ...headers, Accept: "application/pdf" },
      signal,
    });
  } catch (err) {
    throw toTransportError(err);
  }

  if (!res.ok) {
    const reason = reasonFromHttpStatus(res.status);
    const retryAfterMs = reason === "rate_limited" ? parseRetryAfter(res.headers) : undefined;
    throw new InvoiceDocumentError(reason, res.status, retryAfterMs);
  }

  // Reject oversized documents before buffering them into memory.
  const declaredBytes = Number(res.headers.get("content-length"));
  if (Number.isFinite(declaredBytes) && declaredBytes > INVOICE_DOCUMENT_LIMITS.maxBytes) {
    throw new InvoiceDocumentError("too_large", res.status);
  }

  try {
    const content = Buffer.from(await res.arrayBuffer());
    return {
      content,
      contentType: res.headers.get("content-type") ?? "",
      headers: res.headers,
    };
  } catch (err) {
    throw toTransportError(err);
  }
}

// Abort errors are DOMExceptions, which are not always `instanceof Error`
// across realms — match on name only.
function toTransportError(err: unknown): InvoiceDocumentError {
  const name = (err as { name?: unknown } | null)?.name;
  return new InvoiceDocumentError(
    name === "TimeoutError" || name === "AbortError" ? "timeout" : "provider_error",
  );
}

function parseRetryAfter(headers: Headers): number {
  const parsed = Number(headers.get("retry-after"));
  return headers.get("retry-after") !== null && Number.isFinite(parsed) && parsed >= 0
    ? parsed * 1000
    : DEFAULT_RETRY_AFTER_MS;
}
