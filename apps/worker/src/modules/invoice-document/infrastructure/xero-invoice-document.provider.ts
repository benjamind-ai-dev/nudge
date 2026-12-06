import { Injectable } from "@nestjs/common";
import type { ProviderName } from "@nudge/connections-domain";
import type {
  InvoiceDocumentFetchArgs,
  InvoiceDocumentProvider,
  RawInvoiceDocument,
} from "../domain/invoice-document";
import { fetchPdf } from "./fetch-pdf";

const XERO_BASE = "https://api.xero.com/api.xro/2.0";

function headerNumber(headers: Headers, name: string): number | undefined {
  const raw = headers.get(name);
  if (raw === null) return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
}

@Injectable()
export class XeroInvoiceDocumentProvider implements InvoiceDocumentProvider {
  readonly name: ProviderName = "xero";

  async fetchDocument(args: InvoiceDocumentFetchArgs): Promise<RawInvoiceDocument> {
    const url = `${XERO_BASE}/Invoices/${encodeURIComponent(args.externalId)}`;
    const { content, contentType, headers } = await fetchPdf(
      url,
      {
        Authorization: `Bearer ${args.tokens.accessToken}`,
        "xero-tenant-id": args.tenantId,
      },
      args.signal,
    );

    const minuteRemaining = headerNumber(headers, "x-minlimit-remaining");
    const dayRemaining = headerNumber(headers, "x-daylimit-remaining");
    const rateLimit =
      minuteRemaining !== undefined || dayRemaining !== undefined
        ? { minuteRemaining, dayRemaining }
        : undefined;

    return { content, contentType, ...(rateLimit && { rateLimit }) };
  }
}
