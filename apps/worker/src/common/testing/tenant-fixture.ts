import type { PrismaClient } from "@nudge/database";
import { randomUUID } from "crypto";

/**
 * Integration-test fixture: one account + business with a customer, a
 * sequence and a step. Call `cleanup()` in afterEach.
 */
export interface TenantFixture {
  accountId: string;
  businessId: string;
  tierId: string;
  customerId: string;
  sequenceId: string;
  stepId: string;
  ownerAlertStepId: string;
  mkCustomer(contactEmail: string | null): Promise<string>;
  mkInvoice(customerId: string, overrides?: { balanceDueCents?: number }): Promise<string>;
  mkRun(
    invoiceId: string,
    status: "active" | "paused" | "stopped" | "completed",
    stoppedReason?: string,
  ): Promise<string>;
  mkMessage(args: {
    invoiceId: string;
    customerId: string;
    sequenceRunId: string;
    status: string;
    recipientEmail: string | null;
    stepId?: string;
  }): Promise<string>;
  cleanup(): Promise<void>;
}

export async function createTenantFixture(
  prisma: PrismaClient,
  contactEmail: string | null = "ap@globex.test",
): Promise<TenantFixture> {
  const account = await prisma.account.create({
    data: {
      name: "Test",
      email: `t-${randomUUID()}@example.com`,
      plan: "starter",
      status: "active",
      maxBusinesses: 1,
    },
  });
  const business = await prisma.business.create({
    data: {
      accountId: account.id,
      name: "Biz",
      accountingProvider: "quickbooks",
      senderName: "Sender",
      senderEmail: "s@example.com",
      timezone: "UTC",
    },
  });
  const businessId = business.id;
  const tier = await prisma.relationshipTier.create({
    data: { businessId, name: "Default", isDefault: true, sortOrder: 0 },
  });
  const sequence = await prisma.sequence.create({
    data: { businessId, relationshipTierId: tier.id, name: "Default Sequence" },
  });
  const step = await prisma.sequenceStep.create({
    data: {
      sequenceId: sequence.id,
      stepOrder: 1,
      delayDays: 0,
      channel: "email",
      subjectTemplate: "Hi",
      bodyTemplate: "Body",
    },
    select: { id: true },
  });
  const ownerAlertStep = await prisma.sequenceStep.create({
    data: {
      sequenceId: sequence.id,
      stepOrder: 2,
      delayDays: 1,
      channel: "email",
      subjectTemplate: "Owner",
      bodyTemplate: "Body",
      isOwnerAlert: true,
    },
    select: { id: true },
  });

  const mkCustomer = async (email: string | null): Promise<string> => {
    const customer = await prisma.customer.create({
      data: {
        businessId,
        externalId: `cust-${randomUUID()}`,
        provider: "quickbooks",
        companyName: "Acme",
        contactEmail: email,
        relationshipTierId: tier.id,
      },
      select: { id: true },
    });
    return customer.id;
  };

  const customerId = await mkCustomer(contactEmail);

  return {
    accountId: account.id,
    businessId,
    tierId: tier.id,
    customerId,
    sequenceId: sequence.id,
    stepId: step.id,
    ownerAlertStepId: ownerAlertStep.id,
    mkCustomer,
    async mkInvoice(forCustomerId, overrides) {
      const balance = overrides?.balanceDueCents ?? 10_000;
      const invoice = await prisma.invoice.create({
        data: {
          businessId,
          customerId: forCustomerId,
          externalId: `inv-${randomUUID()}`,
          provider: "quickbooks",
          invoiceNumber: `INV-${randomUUID().slice(0, 6)}`,
          amountCents: 10_000,
          amountPaidCents: 0,
          balanceDueCents: balance,
          currency: "USD",
          dueDate: new Date("2026-01-01"),
          status: "overdue",
        },
        select: { id: true },
      });
      return invoice.id;
    },
    async mkRun(invoiceId, status, stoppedReason) {
      const run = await prisma.sequenceRun.create({
        data: {
          invoiceId,
          sequenceId: sequence.id,
          currentStepId: step.id,
          status,
          stoppedReason: stoppedReason ?? null,
          startedAt: new Date("2026-01-01T09:00:00Z"),
        },
        select: { id: true },
      });
      return run.id;
    },
    async mkMessage(args) {
      const message = await prisma.message.create({
        data: {
          sequenceRunId: args.sequenceRunId,
          sequenceStepId: args.stepId ?? step.id,
          invoiceId: args.invoiceId,
          customerId: args.customerId,
          businessId,
          channel: "email",
          recipientEmail: args.recipientEmail,
          subject: "Hi",
          body: "Body",
          status: args.status,
        },
        select: { id: true },
      });
      return message.id;
    },
    async cleanup() {
      await prisma.message.deleteMany({ where: { businessId } });
      await prisma.sequenceRun.deleteMany({ where: { sequenceId: sequence.id } });
      await prisma.connection.deleteMany({ where: { businessId } });
      await prisma.sequence.deleteMany({ where: { businessId } });
      await prisma.invoice.deleteMany({ where: { businessId } });
      await prisma.customer.deleteMany({ where: { businessId } });
      await prisma.relationshipTier.deleteMany({ where: { businessId } });
      await prisma.business.deleteMany({ where: { id: businessId } });
      await prisma.account.deleteMany({ where: { id: account.id } });
    },
  };
}
