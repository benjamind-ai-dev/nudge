import { Test } from "@nestjs/testing";
import { PrismaClient } from "@nudge/database";
import { randomUUID } from "crypto";
import { PRISMA_CLIENT } from "../../../common/database/database.module";
import { PrismaMessageSendRepository } from "./prisma-message-send.repository";

describe("PrismaMessageSendRepository (integration)", () => {
  let prisma: PrismaClient;
  let repo: PrismaMessageSendRepository;

  let accountId: string;
  let businessId: string;
  let customerId: string;
  let sequenceId: string;
  let stepId: string;

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
    const module = await Test.createTestingModule({
      providers: [
        PrismaMessageSendRepository,
        { provide: PRISMA_CLIENT, useValue: prisma },
      ],
    }).compile();
    repo = module.get(PrismaMessageSendRepository);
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

    const customer = await prisma.customer.create({
      data: {
        businessId,
        externalId: `cust-${randomUUID()}`,
        provider: "quickbooks",
        companyName: "Acme",
        contactEmail: "ap@acme.example.com",
      },
    });
    customerId = customer.id;

    const sequence = await prisma.sequence.create({
      data: { businessId, name: "Default Sequence" },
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
    await prisma.business.deleteMany({ where: { id: businessId } });
    await prisma.account.deleteMany({ where: { id: accountId } });
  });

  async function addConnection(
    provider: "quickbooks" | "xero",
    status: string,
    lastSyncedAt: Date | null = new Date(),
  ) {
    await prisma.connection.create({
      data: {
        businessId,
        provider,
        status,
        lastSyncedAt,
        accessToken: "x",
        refreshToken: "y",
        tokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
        realmId: `realm-${randomUUID()}`,
      },
    });
  }

  async function addDueRun(provider: "quickbooks" | "xero" = "quickbooks"): Promise<string> {
    const invoice = await prisma.invoice.create({
      data: {
        businessId,
        customerId,
        externalId: `inv-${randomUUID()}`,
        provider,
        amountCents: 10_000,
        amountPaidCents: 0,
        balanceDueCents: 10_000,
        currency: "USD",
        dueDate: new Date("2026-01-01"),
        status: "overdue",
      },
      select: { id: true },
    });
    const run = await prisma.sequenceRun.create({
      data: {
        invoiceId: invoice.id,
        sequenceId,
        currentStepId: stepId,
        status: "active",
        // Far in the past so it sorts first in the cross-tenant scan (take 500,
        // ordered by nextSendAt) even if the shared DB holds other due runs.
        nextSendAt: new Date("2000-01-01T00:00:00Z"),
        startedAt: new Date("2000-01-01T00:00:00Z"),
      },
      select: { id: true },
    });
    return run.id;
  }

  async function readyIds(): Promise<string[]> {
    const ready = await repo.findRunsReadyToSend();
    return ready.filter((r) => r.businessId === businessId).map((r) => r.runId);
  }

  describe("hold sends while the invoice's connection is not connected", () => {
    it("returns a due run when the invoice's provider is connected", async () => {
      await addConnection("quickbooks", "connected");
      const runId = await addDueRun("quickbooks");

      expect(await readyIds()).toEqual([runId]);
      expect(await repo.findRunById(runId, businessId)).not.toBeNull();
    });

    it.each(["expired", "revoked", "error"])(
      "holds a due run when the connection is %s",
      async (status) => {
        await addConnection("quickbooks", status);
        const runId = await addDueRun("quickbooks");

        expect(await readyIds()).toEqual([]);
        expect(await repo.findRunById(runId, businessId)).toBeNull();
      },
    );

    it("holds a due run when the business has no connection", async () => {
      const runId = await addDueRun("quickbooks");

      expect(await readyIds()).toEqual([]);
      expect(await repo.findRunById(runId, businessId)).toBeNull();
    });

    it("holds a run whose own provider is disconnected even if another provider is connected", async () => {
      await addConnection("quickbooks", "expired");
      await addConnection("xero", "connected");
      const qbRunId = await addDueRun("quickbooks");
      const xeroRunId = await addDueRun("xero");

      expect(await readyIds()).toEqual([xeroRunId]);
      expect(await repo.findRunById(qbRunId, businessId)).toBeNull();
      expect(await repo.findRunById(xeroRunId, businessId)).not.toBeNull();
    });

    it("holds a due run when connected but not yet synced since reconnect", async () => {
      await addConnection("quickbooks", "connected", null);
      const runId = await addDueRun("quickbooks");

      expect(await readyIds()).toEqual([]);
      expect(await repo.findRunById(runId, businessId)).toBeNull();
    });

    it("leaves a held run active so it resumes once reconnected", async () => {
      await addConnection("quickbooks", "expired");
      const runId = await addDueRun("quickbooks");
      expect(await readyIds()).toEqual([]);

      await prisma.connection.updateMany({
        where: { businessId, provider: "quickbooks" },
        data: { status: "connected" },
      });

      expect(await readyIds()).toEqual([runId]);
    });
  });

  describe("advanceRunToNextStep", () => {
    // Regression: a run started with "Send by email" unchecked kept
    // firstStepSkip=true after its first step was skipped. With no message
    // sent, every later step also looked like the "first send" and was
    // skipped, so the follow-up finished without one email.
    it("clears the first-email settings once the run moves past its first step", async () => {
      await addConnection("quickbooks", "connected");
      const runId = await addDueRun();
      await prisma.sequenceRun.update({
        where: { id: runId },
        data: {
          firstStepSkip: true,
          firstStepSubject: "Custom subject",
          firstStepBody: "Custom body",
          firstStepIncludePaymentLink: false,
        },
      });
      const step2 = await prisma.sequenceStep.create({
        data: { sequenceId, stepOrder: 2, delayDays: 7, channel: "email", bodyTemplate: "Step 2" },
        select: { id: true },
      });
      const nextSendAt = new Date("2030-01-08T14:00:00Z");

      await repo.advanceRunToNextStep(runId, businessId, step2.id, nextSendAt);

      const run = await prisma.sequenceRun.findUniqueOrThrow({ where: { id: runId } });
      expect(run).toMatchObject({
        currentStepId: step2.id,
        nextSendAt,
        firstStepSkip: null,
        firstStepSubject: null,
        firstStepBody: null,
        firstStepIncludePaymentLink: null,
      });
    });

    it("does not touch another business's run", async () => {
      await addConnection("quickbooks", "connected");
      const runId = await addDueRun();
      await prisma.sequenceRun.update({ where: { id: runId }, data: { firstStepSkip: true } });

      await repo.advanceRunToNextStep(runId, randomUUID(), stepId, new Date("2030-01-01T00:00:00Z"));

      const run = await prisma.sequenceRun.findUniqueOrThrow({ where: { id: runId } });
      expect(run.firstStepSkip).toBe(true);
    });
  });
});
