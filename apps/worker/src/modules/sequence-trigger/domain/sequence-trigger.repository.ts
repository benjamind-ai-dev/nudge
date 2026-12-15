export interface OverdueInvoiceRow {
  invoiceId: string;
  invoiceNumber: string | null;
  customerId: string;
  customerSequenceId: string | null;
  customerSequenceIsActive: boolean | null;
  customerTierId: string | null;
  customerTierSequenceId: string | null;
  customerTierSequenceIsActive: boolean | null;
  dueDate: Date;
  businessId: string;
  businessTimezone: string;
}

/** One page of overdue invoices. `fetched` counts rows read, before dead-address skips. */
export interface OverdueInvoicePage {
  invoices: OverdueInvoiceRow[];
  fetched: number;
  deadAddressSkipped: number;
}

export interface SequenceFirstStep {
  firstStepId: string;
  firstStepDelayDays: number;
}

export interface SequenceTriggerRepository {
  findOverdueInvoicesWithoutRun(limit: number, offset: number): Promise<OverdueInvoicePage>;
  findDefaultTierSequenceId(businessId: string): Promise<string | null>;
  findSequenceFirstStep(sequenceId: string): Promise<SequenceFirstStep | null>;
  createSequenceRun(data: {
    invoiceId: string;
    businessId: string;
    sequenceId: string;
    currentStepId: string;
    status: "active";
    nextSendAt: Date;
    startedAt: Date;
  }): Promise<{ created: boolean; runId: string | null }>;
}

export const SEQUENCE_TRIGGER_REPOSITORY = Symbol("SequenceTriggerRepository");
