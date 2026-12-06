import { Module } from "@nestjs/common";
import { InvoiceSyncModule } from "../invoice-sync/invoice-sync.module";
import { TokenRefreshModule } from "../token-refresh/token-refresh.module";
import { FetchInvoiceDocumentUseCase } from "./application/fetch-invoice-document.use-case";
import {
  INVOICE_DOCUMENT_PROVIDERS,
  type InvoiceDocumentProviderMap,
} from "./domain/invoice-document";
import { QuickbooksInvoiceDocumentProvider } from "./infrastructure/quickbooks-invoice-document.provider";
import { XeroInvoiceDocumentProvider } from "./infrastructure/xero-invoice-document.provider";

@Module({
  imports: [InvoiceSyncModule, TokenRefreshModule],
  providers: [
    QuickbooksInvoiceDocumentProvider,
    XeroInvoiceDocumentProvider,
    {
      provide: INVOICE_DOCUMENT_PROVIDERS,
      useFactory: (
        quickbooks: QuickbooksInvoiceDocumentProvider,
        xero: XeroInvoiceDocumentProvider,
      ): InvoiceDocumentProviderMap => ({ quickbooks, xero }),
      inject: [QuickbooksInvoiceDocumentProvider, XeroInvoiceDocumentProvider],
    },
    FetchInvoiceDocumentUseCase,
  ],
  exports: [FetchInvoiceDocumentUseCase],
})
export class InvoiceDocumentModule {}
