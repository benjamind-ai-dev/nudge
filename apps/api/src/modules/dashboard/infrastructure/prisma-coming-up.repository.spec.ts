import { Test } from "@nestjs/testing";
import { PrismaClient } from "@nudge/database";
import { randomUUID } from "crypto";
import { PRISMA_CLIENT } from "../../../common/database/database.module";
import { PrismaComingUpRepository } from "./prisma-coming-up.repository";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const NOW = new Date();
const UNTIL = new Date(NOW.getTime() + 7 * DAY_MS);

interface Fixture {
  accountId: string;
  businessId: string;
  sequenceId: string;
  stepIds: { named: string; unnamed: string; alert: string };
  customerId: string;
}

async function seedBusiness(
  prisma: PrismaClient,
  opts: { connected?: boolean; accountStatus?: string } = {},
): Promise<Fixture> {
  const account = await prisma.account.create({
    data: {
      name: "Coming Up Account",
      email: `coming-up-${randomUUID()}@example.com`,
      plan: "starter",
      status: opts.accountStatus ?? "active",
      maxBusinesses: 1,
    },
  });
  const business = await prisma.business.create({
    data: {
      accountId: account.id,
      name: "Coming Up Business",
      senderName: "Sender",
      senderEmail: `sender-${randomUUID()}@example.com`,
      timezone: "America/New_York",
      accountingProvider: "quickbooks",
    },
  });
  await prisma.connection.create({
    data: {
      businessId: business.id,
      provider: "quickbooks",
      accessToken: "enc",
      refreshToken: "enc",
      tokenExpiresAt: new Date(NOW.getTime() + DAY_MS),
      status: opts.connected === false ? "revoked" : "connected",
      lastSyncedAt: NOW,
    },
  });
  const customer = await prisma.customer.create({
    data: {
      businessId: business.id,
      externalId: randomUUID(),
      provider: "quickbooks",
      companyName: "Delta LLC",
    },
  });
  const template = await prisma.template.create({
    data: { businessId: business.id, name: "Second reminder", body: "Hi" },
  });
  const sequence = await prisma.sequence.create({
    data: { businessId: business.id, name: "Default", isActive: true },
  });
  const named = await prisma.sequenceStep.create({
    data: { sequenceId: sequence.id, stepOrder: 1, delayDays: 0, channel: "email", bodyTemplate: "Hi", templateId: template.id },
  });
  const unnamed = await prisma.sequenceStep.create({
    data: { sequenceId: sequence.id, stepOrder: 2, delayDays: 7, channel: "email", bodyTemplate: "Hi" },
  });
  const alert = await prisma.sequenceStep.create({
    data: { sequenceId: sequence.id, stepOrder: 3, delayDays: 14, channel: "email", bodyTemplate: "Call them", isOwnerAlert: true },
  });
  return {
    accountId: account.id,
    businessId: business.id,
    sequenceId: sequence.id,
    stepIds: { named: named.id, unnamed: unnamed.id, alert: alert.id },
    customerId: customer.id,
  };
}

async function addRun(
  prisma: PrismaClient,
  f: Fixture,
  opts: {
    invoiceNumber: string;
    stepId: string | null;
    status: string;
    sendInMs: number | null;
    firstStepSkip?: boolean;
  },
): Promise<string> {
  const invoice = await prisma.invoice.create({
    data: {
      businessId: f.businessId,
      customerId: f.customerId,
      externalId: randomUUID(),
      provider: "quickbooks",
      invoiceNumber: opts.invoiceNumber,
      amountCents: 10_000,
      balanceDueCents: 10_000,
      dueDate: new Date(NOW.getTime() - 10 * DAY_MS),
      status: "overdue",
    },
  });
  const run = await prisma.sequenceRun.create({
    data: {
      invoiceId: invoice.id,
      sequenceId: f.sequenceId,
      currentStepId: opts.stepId,
      status: opts.status,
      nextSendAt: opts.sendInMs === null ? null : new Date(NOW.getTime() + opts.sendInMs),
      startedAt: new Date(NOW.getTime() - DAY_MS),
      firstStepSkip: opts.firstStepSkip ?? null,
    },
  });
  return run.id;
}

async function cleanUp(prisma: PrismaClient, accountId: string): Promise<void> {
  await prisma.sequenceRun.deleteMany({ where: { invoice: { business: { accountId } } } });
  await prisma.invoice.deleteMany({ where: { business: { accountId } } });
  await prisma.sequenceStep.deleteMany({ where: { sequence: { business: { accountId } } } });
  await prisma.sequence.deleteMany({ where: { business: { accountId } } });
  await prisma.template.deleteMany({ where: { business: { accountId } } });
  await prisma.customer.deleteMany({ where: { business: { accountId } } });
  await prisma.connection.deleteMany({ where: { business: { accountId } } });
  await prisma.business.deleteMany({ where: { accountId } });
  await prisma.account.deleteMany({ where: { id: accountId } });
}

describe("PrismaComingUpRepository (integration)", () => {
  let prisma: PrismaClient;
  let repo: PrismaComingUpRepository;
  const accounts: string[] = [];

  async function seed(opts?: Parameters<typeof seedBusiness>[1]): Promise<Fixture> {
    const f = await seedBusiness(prisma, opts);
    accounts.push(f.accountId);
    return f;
  }

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
    const moduleRef = await Test.createTestingModule({
      providers: [PrismaComingUpRepository, { provide: PRISMA_CLIENT, useValue: prisma }],
    }).compile();
    repo = moduleRef.get(PrismaComingUpRepository);
  });

  afterAll(async () => {
    for (const id of accounts) await cleanUp(prisma, id);
    await prisma.$disconnect();
  });

  it("lists the emails that will go out in the window, soonest first, with the business time zone", async () => {
    const f = await seed();
    const inTwoDays = await addRun(prisma, f, { invoiceNumber: "INV-2D", stepId: f.stepIds.named, status: "active", sendInMs: 2 * DAY_MS });
    const inOneHour = await addRun(prisma, f, { invoiceNumber: "INV-1H", stepId: f.stepIds.unnamed, status: "active", sendInMs: HOUR_MS });
    const alert = await addRun(prisma, f, { invoiceNumber: "INV-AL", stepId: f.stepIds.alert, status: "active", sendInMs: 3 * DAY_MS });
    // Left out: paused, beyond the window, finished (no next step), stopped.
    await addRun(prisma, f, { invoiceNumber: "INV-PAUSED", stepId: f.stepIds.named, status: "paused", sendInMs: DAY_MS });
    await addRun(prisma, f, { invoiceNumber: "INV-9D", stepId: f.stepIds.named, status: "active", sendInMs: 9 * DAY_MS });
    await addRun(prisma, f, { invoiceNumber: "INV-DONE", stepId: null, status: "completed", sendInMs: null });
    await addRun(prisma, f, { invoiceNumber: "INV-STOP", stepId: f.stepIds.named, status: "stopped", sendInMs: DAY_MS });

    const result = await repo.list(f.businessId, UNTIL, 20);

    expect(result.timezone).toBe("America/New_York");
    expect(result.items.map((i) => i.runId)).toEqual([inOneHour, inTwoDays, alert]);
    expect(result.items[0]).toEqual({
      runId: inOneHour,
      invoiceId: expect.any(String),
      invoiceNumber: "INV-1H",
      customerName: "Delta LLC",
      emailName: "Reminder 2",
      isOwnerAlert: false,
      sendAt: new Date(NOW.getTime() + HOUR_MS).toISOString(),
    });
    expect(result.items[1].emailName).toBe("Second reminder");
    expect(result.items[2]).toMatchObject({ emailName: "Alert to you", isOwnerAlert: true });
  });

  it("numbers a reminder by customer emails only, skipping owner alerts", async () => {
    const f = await seed();
    // Steps: 1 email, 2 email, 3 owner alert, 4 email (no saved email): the 3rd customer email.
    const afterAlert = await prisma.sequenceStep.create({
      data: { sequenceId: f.sequenceId, stepOrder: 4, delayDays: 21, channel: "email", bodyTemplate: "Hi" },
    });
    const run = await addRun(prisma, f, { invoiceNumber: "INV-R3", stepId: afterAlert.id, status: "active", sendInMs: HOUR_MS });

    const result = await repo.list(f.businessId, UNTIL, 20);

    expect(result.items.find((i) => i.runId === run)?.emailName).toBe("Reminder 3");
  });

  it("numbers by place among customer emails, ignoring SMS-only steps and repeated positions", async () => {
    const f = await seed();
    // Steps 1, 2 (email), 3 (alert), then an SMS-only step and a step sharing its position.
    await prisma.sequenceStep.create({
      data: { sequenceId: f.sequenceId, stepOrder: 4, delayDays: 21, channel: "sms", bodyTemplate: "Hi" },
    });
    const samePosition = await prisma.sequenceStep.create({
      data: { sequenceId: f.sequenceId, stepOrder: 4, delayDays: 21, channel: "email", bodyTemplate: "Hi" },
    });
    const last = await prisma.sequenceStep.create({
      data: { sequenceId: f.sequenceId, stepOrder: 5, delayDays: 28, channel: "email", bodyTemplate: "Hi" },
    });
    const third = await addRun(prisma, f, { invoiceNumber: "INV-P4", stepId: samePosition.id, status: "active", sendInMs: HOUR_MS });
    const fourth = await addRun(prisma, f, { invoiceNumber: "INV-P5", stepId: last.id, status: "active", sendInMs: 2 * HOUR_MS });

    const result = await repo.list(f.businessId, UNTIL, 20);
    const nameOf = (id: string) => result.items.find((i) => i.runId === id)?.emailName;

    expect(nameOf(third)).toBe("Reminder 3");
    expect(nameOf(fourth)).toBe("Reminder 4");
  });

  it("leaves out runs the worker is holding: disconnected books or an unpaid account", async () => {
    const disconnected = await seed({ connected: false });
    await addRun(prisma, disconnected, { invoiceNumber: "INV-HELD", stepId: disconnected.stepIds.named, status: "active", sendInMs: DAY_MS });
    const unpaid = await seed({ accountStatus: "past_due" });
    await addRun(prisma, unpaid, { invoiceNumber: "INV-UNPAID", stepId: unpaid.stepIds.named, status: "active", sendInMs: DAY_MS });

    expect((await repo.list(disconnected.businessId, UNTIL, 20)).items).toEqual([]);
    expect((await repo.list(unpaid.businessId, UNTIL, 20)).items).toEqual([]);
  });

  it("never shows another business's emails and respects the limit", async () => {
    const mine = await seed();
    const other = await seed();
    await addRun(prisma, other, { invoiceNumber: "INV-OTHER", stepId: other.stepIds.named, status: "active", sendInMs: DAY_MS });
    for (let i = 0; i < 3; i++) {
      await addRun(prisma, mine, { invoiceNumber: `INV-M${i}`, stepId: mine.stepIds.named, status: "active", sendInMs: (i + 1) * HOUR_MS });
    }

    const result = await repo.list(mine.businessId, UNTIL, 2);

    expect(result.items.map((i) => i.invoiceNumber)).toEqual(["INV-M0", "INV-M1"]);
  });

  it("leaves out a first email the owner chose to skip, but not later ones", async () => {
    const f = await seed();
    await addRun(prisma, f, { invoiceNumber: "INV-SKIP", stepId: f.stepIds.named, status: "active", sendInMs: HOUR_MS, firstStepSkip: true });
    // After the worker skips step 1 it moves the run to step 2 and clears
    // firstStepSkip; no message was ever sent. Step 2 is a real email.
    const later = await addRun(prisma, f, { invoiceNumber: "INV-LATER", stepId: f.stepIds.unnamed, status: "active", sendInMs: DAY_MS });

    const result = await repo.list(f.businessId, UNTIL, 20);

    expect(result.items.map((i) => i.runId)).toEqual([later]);
  });

  it("shows a send that just came due as now, not in the past", async () => {
    const f = await seed();
    await addRun(prisma, f, { invoiceNumber: "INV-DUE", stepId: f.stepIds.named, status: "active", sendInMs: -5 * 60 * 1000 });

    const result = await repo.list(f.businessId, UNTIL, 20);

    expect(result.items).toHaveLength(1);
    expect(new Date(result.items[0].sendAt).getTime()).toBeGreaterThanOrEqual(NOW.getTime());
  });

  it("leaves out runs stuck in the past (the worker can't send them) so they don't crowd the list", async () => {
    const f = await seed();
    await addRun(prisma, f, { invoiceNumber: "INV-STUCK", stepId: f.stepIds.named, status: "active", sendInMs: -3 * DAY_MS });
    const real = await addRun(prisma, f, { invoiceNumber: "INV-REAL", stepId: f.stepIds.named, status: "active", sendInMs: DAY_MS });

    const result = await repo.list(f.businessId, UNTIL, 1);

    expect(result.items.map((i) => i.runId)).toEqual([real]);
  });

  it("leaves out SMS-only steps (Coming up lists emails)", async () => {
    const f = await seed();
    const smsStep = await prisma.sequenceStep.create({
      data: { sequenceId: f.sequenceId, stepOrder: 4, delayDays: 20, channel: "sms", bodyTemplate: "Hi" },
    });
    await addRun(prisma, f, { invoiceNumber: "INV-SMS", stepId: smsStep.id, status: "active", sendInMs: DAY_MS });

    expect((await repo.list(f.businessId, UNTIL, 20)).items).toEqual([]);
  });
});
