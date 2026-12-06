import { Injectable } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import type { ProviderName } from "@nudge/connections-domain";
import { Env } from "../../../common/config/env.schema";
import {
  MINOR_VERSION,
  QUICKBOOKS_PROD_BASE,
  QUICKBOOKS_SANDBOX_BASE,
} from "../../invoice-sync/infrastructure/quickbooks-invoice-sync.provider";
import type {
  InvoiceDocumentFetchArgs,
  InvoiceDocumentProvider,
  RawInvoiceDocument,
} from "../domain/invoice-document";
import { fetchPdf } from "./fetch-pdf";

@Injectable()
export class QuickbooksInvoiceDocumentProvider implements InvoiceDocumentProvider {
  readonly name: ProviderName = "quickbooks";

  constructor(private readonly config: ConfigService<Env, true>) {}

  async fetchDocument(args: InvoiceDocumentFetchArgs): Promise<RawInvoiceDocument> {
    const base =
      this.config.get("QUICKBOOKS_ENVIRONMENT", { infer: true }) === "production"
        ? QUICKBOOKS_PROD_BASE
        : QUICKBOOKS_SANDBOX_BASE;
    const url =
      `${base}/v3/company/${encodeURIComponent(args.tenantId)}` +
      `/invoice/${encodeURIComponent(args.externalId)}/pdf?minorversion=${MINOR_VERSION}`;

    const { content, contentType } = await fetchPdf(
      url,
      { Authorization: `Bearer ${args.tokens.accessToken}` },
      args.signal,
    );
    return { content, contentType };
  }
}
