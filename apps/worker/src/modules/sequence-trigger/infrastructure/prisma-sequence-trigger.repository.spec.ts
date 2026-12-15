import { Test } from "@nestjs/testing";
import { PrismaClient } from "@nudge/database";
import { randomUUID } from "crypto";
import { PRISMA_CLIENT } from "../../../common/database/database.module";
import { PrismaSequenceTriggerRepository } from "./prisma-sequence-trigger.repository";

describe("PrismaSequenceTriggerRepository (integration)", () => {
  let prisma: PrismaClient;
  let repo: PrismaSequenceTriggerRepository;

  let accountId: string;
  let businessId: string;
  let tierId: string;
  let customerId: string;
  let sequenceId: string;
  let stepId: string;

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
    const module = await Test.createTestingModule({
      providers: [
        PrismaSequenceTriggerRepository,
        { provide: PRISMA_CLIENT, useValue: prisma },
      ],
    }).compile();
    repo = module.get(PrismaSequenceTriggerRepository);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    const account = await prisma.account.create({
      data: {
        name: "Test",
        email: `t-${randomUUID()}@example.com`,
        plan: "starter",
        status: "active",
        maxBusinesses: 1,
      },
    });
    accountId = account.id;

    const business = await prisma.business.create({
      data: {
        accountId,
        name: "Biz",
        accountingProvider: "quickbooks",
        senderName: "Sender",
        senderEmail: "s@example.com",
        timezone: "UTC",
      },
    });
    businessId = business.id;

    const tier = await prisma.relationshipTier.create({
      data: {
        businessId,
        name: "Default",
        isDefault: true,
        sortOrder: 0,
      },
    });
    tierId = tier.id;

    const customer = await prisma.customer.create({
      data: {
        businessId,
        externalId: `cust-${randomUUID()}`,
        provider: "quickbooks",
        companyName: "Acme",
        relationshipTierId: tierId,
      },
    });
    customerId = customer.id;

    const sequence = await prisma.sequence.create({
      data: {
        businessId,
        relationshipTierId: tierId,
        name: "Default Sequence",
      },
    });
    sequenceId = sequence.id;

    const step = await prisma.sequenceStep.create({
      data: {
        sequenceId,
        stepOrder: 1,
        delayDays: 0,
        channel: "email",
        subjectTemplate: "Hi",
        bodyTemplate: "Body",
      },
      select: { id: true },
    });
    stepId = step.id;
  });

  afterEach(async () => {
    await prisma.sequenceRun.deleteMany({ where: { sequenceId } });
    await prisma.connection.deleteMany({ where: { businessId } });
    await prisma.sequence.deleteMany({ where: { businessId } });
    await prisma.invoice.deleteMany({ where: { businessId } });
    await prisma.customer.deleteMany({ where: { businessId } });
    await prisma.relationshipTier.deleteMany({ where: { businessId } });
    await prisma.business.deleteMany({ where: { id: businessId } });
    await prisma.account.deleteMany({ where: { id: accountId } });
  });

  describe("findOverdueInvoicesWithoutRun exclusion rules", () => {
    async function mkOverdueInvoice() {
      return prisma.invoice.create({
        data: {
          businessId,
          customerId,
          externalId: `inv-${randomUUID()}`,
          provider: "quickbooks",
          amountCents: 10_000,
          amountPaidCents: 0,
          balanceDueCents: 10_000,
          currency: "USD",
          dueDate: new Date("2026-01-01"),
          status: "overdue",
        },
        select: { id: true },
      });
    }

    async function attachConnection() {
      await prisma.connection.create({
        data: {
          businessId,
          provider: "quickbooks",
          status: "connected",
          accessToken: "x",
          refreshToken: "y",
          tokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
          realmId: `realm-${randomUUID()}`,
        },
      });
    }

    it("excludes invoices whose last run was manually stopped", async () => {
      await attachConnection();
      const invoice = await mkOverdueInvoice();

      await prisma.sequenceRun.create({
        data: {
          invoiceId: invoice.id,
          sequenceId,
          currentStepId: stepId,
          status: "stopped",
          stoppedReason: "manual_stop",
          startedAt: new Date("2026-01-01T09:00:00Z"),
          completedAt: new Date("2026-01-02T09:00:00Z"),
        },
      });

      const rows = await repo.findOverdueInvoicesWithoutRun(100, 0);
      expect(rows.find((r) => r.invoiceId === invoice.id)).toBeUndefined();
    });

    it("excludes invoices whose last run was stopped because the email bounced", async () => {
      await attachConnection();
      const invoice = await mkOverdueInvoice();

      await prisma.sequenceRun.create({
        data: {
          invoiceId: invoice.id,
          sequenceId,
          currentStepId: stepId,
          status: "stopped",
          stoppedReason: "email_bounced",
          startedAt: new Date("2026-01-01T09:00:00Z"),
          completedAt: new Date("2026-01-02T09:00:00Z"),
        },
      });

      const rows = await repo.findOverdueInvoicesWithoutRun(100, 0);
      expect(rows.find((r) => r.invoiceId === invoice.id)).toBeUndefined();
    });

    it("excludes invoices whose last run was stopped because of a spam complaint", async () => {
      await attachConnection();
      const invoice = await mkOverdueInvoice();

      await prisma.sequenceRun.create({
        data: {
          invoiceId: invoice.id,
          sequenceId,
          currentStepId: stepId,
          status: "stopped",
          stoppedReason: "spam_complaint",
          startedAt: new Date("2026-01-01T09:00:00Z"),
          completedAt: new Date("2026-01-02T09:00:00Z"),
        },
      });

      const rows = await repo.findOverdueInvoicesWithoutRun(100, 0);
      expect(rows.find((r) => r.invoiceId === invoice.id)).toBeUndefined();
    });

    it("INCLUDES invoices whose only previous run was stopped because payment_received", async () => {
      await attachConnection();
      const invoice = await mkOverdueInvoice();

      await prisma.sequenceRun.create({
        data: {
          invoiceId: invoice.id,
          sequenceId,
          currentStepId: stepId,
          status: "stopped",
          stoppedReason: "payment_received",
          startedAt: new Date("2026-01-01T09:00:00Z"),
          completedAt: new Date("2026-01-02T09:00:00Z"),
        },
      });

      const rows = await repo.findOverdueInvoicesWithoutRun(100, 0);
      expect(rows.find((r) => r.invoiceId === invoice.id)).toBeDefined();
    });
  });

  describe("createSequenceRun", () => {
    const nextSendAt = new Date("2026-02-01T12:00:00Z");
    const startedAt = new Date("2026-01-15T09:00:00Z");

    it("returns created=false when the invoice was paid before the run could be created", async () => {
      const invoice = await prisma.invoice.create({
        data: {
          businessId,
          customerId,
          externalId: `inv-${randomUUID()}`,
          provider: "quickbooks",
          amountCents: 10_000,
          amountPaidCents: 10_000,
          balanceDueCents: 0,
          currency: "USD",
          dueDate: new Date("2026-01-01"),
          status: "paid",
        },
        select: { id: true },
      });

      const result = await repo.createSequenceRun({
        invoiceId: invoice.id,
        businessId,
        sequenceId,
        currentStepId: stepId,
        status: "active",
        nextSendAt,
        startedAt,
      });

      expect(result).toEqual({ created: false, runId: null });

      const count = await prisma.sequenceRun.count({
        where: { invoiceId: invoice.id },
      });
      expect(count).toBe(0);
    });

    it("returns created=false when the invoice was voided before the run could be created", async () => {
      const invoice = await prisma.invoice.create({
        data: {
          businessId,
          customerId,
          externalId: `inv-${randomUUID()}`,
          provider: "quickbooks",
          amountCents: 10_000,
          amountPaidCents: 0,
          balanceDueCents: 10_000,
          currency: "USD",
          dueDate: new Date("2026-01-01"),
          status: "voided",
        },
        select: { id: true },
      });

      const result = await repo.createSequenceRun({
        invoiceId: invoice.id,
        businessId,
        sequenceId,
        currentStepId: stepId,
        status: "active",
        nextSendAt,
        startedAt,
      });

      expect(result).toEqual({ created: false, runId: null });

      const count = await prisma.sequenceRun.count({
        where: { invoiceId: invoice.id },
      });
      expect(count).toBe(0);
    });

    it("returns created=false when the invoiceId belongs to a different business (cross-tenant guard)", async () => {
      // Create an invoice under the test business — open status, would normally
      // be eligible for sequence-run creation.
      const ownInvoice = await prisma.invoice.create({
        data: {
          businessId,
          customerId,
          externalId: `inv-${randomUUID()}`,
          provider: "quickbooks",
          amountCents: 10_000,
          amountPaidCents: 0,
          balanceDueCents: 10_000,
          currency: "USD",
          dueDate: new Date("2026-01-01"),
          status: "open",
        },
        select: { id: true },
      });

      // Spin up a SECOND business — the call below will pass this business's id
      // alongside the first business's invoice id. The tenant-scoped findFirst
      // must return null, so createSequenceRun should report created=false.
      const otherAccount = await prisma.account.create({
        data: {
          name: "Other",
          email: `other-${randomUUID()}@example.com`,
          plan: "starter",
          status: "active",
          maxBusinesses: 1,
        },
      });
      const otherBusiness = await prisma.business.create({
        data: {
          accountId: otherAccount.id,
          name: "Other Biz",
          accountingProvider: "quickbooks",
          senderName: "Sender",
          senderEmail: "s@example.com",
          timezone: "UTC",
        },
      });

      const result = await repo.createSequenceRun({
        invoiceId: ownInvoice.id,
        businessId: otherBusiness.id,
        sequenceId,
        currentStepId: stepId,
        status: "active",
        nextSendAt,
        startedAt,
      });

      expect(result).toEqual({ created: false, runId: null });

      const count = await prisma.sequenceRun.count({
        where: { invoiceId: ownInvoice.id },
      });
      expect(count).toBe(0);

      await prisma.business.delete({ where: { id: otherBusiness.id } });
      await prisma.account.delete({ where: { id: otherAccount.id } });
    });
  });
});
