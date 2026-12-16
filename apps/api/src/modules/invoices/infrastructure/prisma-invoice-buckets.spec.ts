import { Test } from "@nestjs/testing";
import { PrismaClient } from "@nudge/database";
import { randomUUID } from "crypto";
import { STOPPED_REASONS, type InvoiceBucket } from "@nudge/shared";
import { PRISMA_CLIENT } from "../../../common/database/database.module";
import { PrismaInvoiceRepository } from "./prisma-invoice.repository";
import { PrismaDashboardSummaryRepository } from "../../dashboard/infrastructure/prisma-dashboard-summary.repository";
import { startOfUtcDay } from "../../../common/invoices/invoice-buckets";

// RD-12: one definition of the invoice buckets, shared by Home and Invoices.
// Every amount below is hand-computed; the three unpaid buckets must add up
// exactly to the dashboard's "Outstanding".

const DAY_MS = 24 * 60 * 60 * 1000;

// One fixed clock for seeding and querying, so a run across midnight UTC
// can't move an invoice between buckets.
const NOW = new Date();

function dueIn(days: number): Date {
  return new Date(startOfUtcDay(NOW).getTime() + days * DAY_MS);
}

type RunSpec =
  | { status: "active" | "paused" | "completed" }
  | { status: "stopped"; reason: string };

interface InvoiceSpec {
  key: string;
  status: string;
  amountCents: number;
  balanceDueCents: number;
  dueInDays: number;
  paidDaysAgo?: number;
  run?: RunSpec;
}

interface Seeded {
  accountId: string;
  businessId: string;
  ids: Record<string, string>;
}

async function seedBusiness(prisma: PrismaClient, invoices: InvoiceSpec[]): Promise<Seeded> {
  const account = await prisma.account.create({
    data: {
      name: "Buckets Account",
      email: `buckets-${randomUUID()}@example.com`,
      plan: "starter",
      status: "active",
      maxBusinesses: 1,
    },
  });
  const business = await prisma.business.create({
    data: {
      accountId: account.id,
      name: "Buckets Business",
      senderName: "Sender",
      senderEmail: `sender-${randomUUID()}@example.com`,
      timezone: "America/New_York",
      accountingProvider: "quickbooks",
    },
  });
  const customer = await prisma.customer.create({
    data: {
      businessId: business.id,
      externalId: randomUUID(),
      provider: "qbo",
      companyName: "Cool Cars",
    },
  });
  const sequence = await prisma.sequence.create({
    data: { businessId: business.id, name: "Default", isActive: true },
  });

  const ids: Record<string, string> = {};
  for (const spec of invoices) {
    const invoice = await prisma.invoice.create({
      data: {
        businessId: business.id,
        customerId: customer.id,
        externalId: randomUUID(),
        provider: "qbo",
        invoiceNumber: spec.key,
        amountCents: spec.amountCents,
        amountPaidCents: spec.amountCents - spec.balanceDueCents,
        balanceDueCents: spec.balanceDueCents,
        dueDate: dueIn(spec.dueInDays),
        status: spec.status,
        paidAt:
          spec.paidDaysAgo === undefined
            ? null
            : new Date(NOW.getTime() - spec.paidDaysAgo * DAY_MS),
      },
    });
    ids[spec.key] = invoice.id;
    if (spec.run) {
      await prisma.sequenceRun.create({
        data: {
          invoiceId: invoice.id,
          sequenceId: sequence.id,
          status: spec.run.status,
          stoppedReason: spec.run.status === "stopped" ? spec.run.reason : null,
          startedAt: new Date(NOW.getTime() - 30 * DAY_MS),
        },
      });
    }
  }
  return { accountId: account.id, businessId: business.id, ids };
}

async function cleanUp(prisma: PrismaClient, accountId: string): Promise<void> {
  await prisma.sequenceRun.deleteMany({ where: { invoice: { business: { accountId } } } });
  await prisma.invoice.deleteMany({ where: { business: { accountId } } });
  await prisma.sequence.deleteMany({ where: { business: { accountId } } });
  await prisma.customer.deleteMany({ where: { business: { accountId } } });
  await prisma.business.deleteMany({ where: { accountId } });
  await prisma.account.deleteMany({ where: { id: accountId } });
}

// Hand-computed expectations (cents):
//   not due:          A 10_000 + B 20_000 + J 3_333            = 33_333  (3)
//   following up:     C 40_000 + D 50_000 + H 4_444            = 94_444  (3)
//   not followed up:  E 60_000 + F 70_000 + G 80_000 + I 5_555 = 215_555 (4), oldest I = 40 days
//   outstanding:      33_333 + 94_444 + 215_555                = 343_332 (10)
//   paid (90 days):   K 7_700                                  = 7_700   (1)
const MAIN_BUSINESS: InvoiceSpec[] = [
  // Not due yet: due today or later, with or without a run.
  { key: "A", status: "open", amountCents: 10_000, balanceDueCents: 10_000, dueInDays: 1 },
  { key: "B", status: "open", amountCents: 20_000, balanceDueCents: 20_000, dueInDays: 0, run: { status: "active" } },
  { key: "J", status: "partial", amountCents: 10_000, balanceDueCents: 3_333, dueInDays: 5 },
  // Following up: overdue with an active or paused run.
  { key: "C", status: "overdue", amountCents: 40_000, balanceDueCents: 40_000, dueInDays: -5, run: { status: "active" } },
  { key: "D", status: "overdue", amountCents: 50_000, balanceDueCents: 50_000, dueInDays: -12, run: { status: "paused" } },
  { key: "H", status: "partial", amountCents: 10_000, balanceDueCents: 4_444, dueInDays: -10, run: { status: "active" } },
  // Overdue, not followed up: no run, a finished run, or a stopped one.
  { key: "E", status: "overdue", amountCents: 60_000, balanceDueCents: 60_000, dueInDays: -20 },
  { key: "F", status: "overdue", amountCents: 70_000, balanceDueCents: 70_000, dueInDays: -30, run: { status: "completed" } },
  { key: "G", status: "overdue", amountCents: 80_000, balanceDueCents: 80_000, dueInDays: -3, run: { status: "stopped", reason: STOPPED_REASONS.CLIENT_REPLIED } },
  { key: "I", status: "partial", amountCents: 10_000, balanceDueCents: 5_555, dueInDays: -40 },
  // Paid: last 90 days only.
  { key: "K", status: "paid", amountCents: 7_700, balanceDueCents: 0, dueInDays: -15, paidDaysAgo: 10 },
  { key: "L", status: "paid", amountCents: 9_900, balanceDueCents: 0, dueInDays: -150, paidDaysAgo: 120 },
  // In no bucket: voided, and an open invoice with nothing left to pay.
  { key: "M", status: "voided", amountCents: 50_000, balanceDueCents: 50_000, dueInDays: -5 },
  { key: "N", status: "open", amountCents: 12_000, balanceDueCents: 0, dueInDays: -5 },
];

const EXPECTED_KEYS: Record<InvoiceBucket, string[]> = {
  not_due: ["A", "B", "J"],
  following_up: ["C", "D", "H"],
  not_followed_up: ["E", "F", "G", "I"],
  paid: ["K"],
};

describe("Invoice buckets (integration)", () => {
  let prisma: PrismaClient;
  let invoices: PrismaInvoiceRepository;
  let dashboard: PrismaDashboardSummaryRepository;
  let main: Seeded;
  let other: Seeded;

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
    const moduleRef = await Test.createTestingModule({
      providers: [
        PrismaInvoiceRepository,
        PrismaDashboardSummaryRepository,
        { provide: PRISMA_CLIENT, useValue: prisma },
      ],
    }).compile();
    invoices = moduleRef.get(PrismaInvoiceRepository);
    dashboard = moduleRef.get(PrismaDashboardSummaryRepository);

    main = await seedBusiness(prisma, MAIN_BUSINESS);
    // Another tenant with an overdue, unfollowed invoice: must never leak in.
    other = await seedBusiness(prisma, [
      { key: "X", status: "overdue", amountCents: 99_999, balanceDueCents: 99_999, dueInDays: -60 },
    ]);
  });

  afterAll(async () => {
    if (main) await cleanUp(prisma, main.accountId);
    if (other) await cleanUp(prisma, other.accountId);
    await prisma.$disconnect();
  });

  it("puts each unpaid invoice in exactly one bucket with hand-computed totals", async () => {
    const totals = await invoices.getBucketTotals(main.businessId, NOW);

    expect(totals.notDue).toEqual({ totalCents: 33_333, count: 3 });
    expect(totals.followingUp).toEqual({ totalCents: 94_444, count: 3 });
    expect(totals.notFollowedUp).toEqual({ totalCents: 215_555, count: 4, oldestDaysOverdue: 40 });
    expect(totals.paid).toEqual({ totalCents: 7_700, count: 1 });
  });

  it("the three unpaid buckets add up exactly to Outstanding", async () => {
    const totals = await invoices.getBucketTotals(main.businessId, NOW);
    const outstanding = await dashboard.getOutstanding(main.businessId);

    expect(outstanding).toEqual({ totalCents: 343_332, count: 10 });
    expect(
      totals.notDue.totalCents + totals.followingUp.totalCents + totals.notFollowedUp.totalCents,
    ).toBe(outstanding.totalCents);
    expect(totals.notDue.count + totals.followingUp.count + totals.notFollowedUp.count).toBe(
      outstanding.count,
    );
  });

  it("the aging breakdown covers the same invoices as Outstanding", async () => {
    const aging = await dashboard.getAgingBuckets(main.businessId);
    const parts = Object.values(aging);

    expect(parts.reduce((sum, b) => sum + b.totalCents, 0)).toBe(343_332);
    expect(parts.reduce((sum, b) => sum + b.count, 0)).toBe(10);
  });

  it.each(Object.keys(EXPECTED_KEYS) as InvoiceBucket[])(
    "the list filtered by %s shows exactly that bucket's invoices",
    async (bucket) => {
      const result = await invoices.findManyByFilter({
        businessId: main.businessId,
        limit: 100,
        followUpState: bucket,
        asOf: NOW,
        sortBy: "due_date",
        sortOrder: "asc",
      });

      const keys = result.items.map((i) => i.invoiceNumber).sort();
      expect(keys).toEqual([...EXPECTED_KEYS[bucket]].sort());
      expect(result.total).toBe(EXPECTED_KEYS[bucket].length);
    },
  );

  it("never counts another business's invoices", async () => {
    const totals = await invoices.getBucketTotals(other.businessId, NOW);
    expect(totals.notFollowedUp).toEqual({ totalCents: 99_999, count: 1, oldestDaysOverdue: 60 });
    expect(totals.notDue).toEqual({ totalCents: 0, count: 0 });
    expect(totals.followingUp).toEqual({ totalCents: 0, count: 0 });
    expect(totals.paid).toEqual({ totalCents: 0, count: 0 });
  });

  it("reports no oldest invoice when nothing is overdue and unfollowed", async () => {
    const empty = await seedBusiness(prisma, [
      { key: "Z", status: "open", amountCents: 1_000, balanceDueCents: 1_000, dueInDays: 3 },
    ]);
    try {
      const totals = await invoices.getBucketTotals(empty.businessId, NOW);
      expect(totals.notFollowedUp).toEqual({ totalCents: 0, count: 0, oldestDaysOverdue: null });
    } finally {
      await cleanUp(prisma, empty.accountId);
    }
  });

  it("an invoice whose run is stopped for a bounce stays overdue, not followed up", async () => {
    const bounced = await seedBusiness(prisma, [
      { key: "Q", status: "overdue", amountCents: 2_500, balanceDueCents: 2_500, dueInDays: -7, run: { status: "stopped", reason: STOPPED_REASONS.EMAIL_BOUNCED } },
    ]);
    try {
      const totals = await invoices.getBucketTotals(bounced.businessId, NOW);
      expect(totals.notFollowedUp).toEqual({ totalCents: 2_500, count: 1, oldestDaysOverdue: 7 });
      expect(totals.followingUp.count).toBe(0);
    } finally {
      await cleanUp(prisma, bounced.accountId);
    }
  });
});

