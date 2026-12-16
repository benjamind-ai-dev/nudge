import { Test } from "@nestjs/testing";
import { PrismaClient } from "@nudge/database";
import { randomUUID } from "crypto";
import { PRISMA_CLIENT } from "../../../common/database/database.module";
import { PrismaRecentWinsRepository } from "./prisma-recent-wins.repository";
import { PrismaDashboardSummaryRepository } from "./prisma-dashboard-summary.repository";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = new Date();

describe("PrismaRecentWinsRepository (integration)", () => {
  let prisma: PrismaClient;
  let repo: PrismaRecentWinsRepository;
  let summary: PrismaDashboardSummaryRepository;
  let accountId: string;
  let businessId: string;
  let otherBusinessId: string;
  let customerId: string;

  async function addInvoice(
    biz: string,
    opts: { number: string; status: string; amountCents: number; amountPaidCents: number; paidDaysAgo: number | null },
  ): Promise<void> {
    await prisma.invoice.create({
      data: {
        businessId: biz,
        customerId,
        externalId: randomUUID(),
        provider: "quickbooks",
        invoiceNumber: opts.number,
        amountCents: opts.amountCents,
        amountPaidCents: opts.amountPaidCents,
        balanceDueCents: opts.amountCents - opts.amountPaidCents,
        dueDate: new Date(NOW.getTime() - 30 * DAY_MS),
        status: opts.status,
        paidAt: opts.paidDaysAgo === null ? null : new Date(NOW.getTime() - opts.paidDaysAgo * DAY_MS),
      },
    });
  }

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
    const moduleRef = await Test.createTestingModule({
      providers: [
        PrismaRecentWinsRepository,
        PrismaDashboardSummaryRepository,
        { provide: PRISMA_CLIENT, useValue: prisma },
      ],
    }).compile();
    repo = moduleRef.get(PrismaRecentWinsRepository);
    summary = moduleRef.get(PrismaDashboardSummaryRepository);

    const account = await prisma.account.create({
      data: { name: "Wins", email: `wins-${randomUUID()}@example.com`, plan: "starter", status: "active", maxBusinesses: 2 },
    });
    accountId = account.id;
    const makeBusiness = () =>
      prisma.business.create({
        data: {
          accountId,
          name: "Wins Business",
          senderName: "Sender",
          senderEmail: `sender-${randomUUID()}@example.com`,
          timezone: "America/New_York",
          accountingProvider: "quickbooks",
        },
      });
    businessId = (await makeBusiness()).id;
    otherBusinessId = (await makeBusiness()).id;
    customerId = (
      await prisma.customer.create({
        data: { businessId, externalId: randomUUID(), provider: "quickbooks", companyName: "Northwind" },
      })
    ).id;

    // Closed with $900 paid + $100 credit: the win is $900, like the recovered total.
    await addInvoice(businessId, { number: "INV-CREDIT", status: "paid", amountCents: 100_000, amountPaidCents: 90_000, paidDaysAgo: 1 });
    await addInvoice(businessId, { number: "INV-FULL", status: "paid", amountCents: 50_000, amountPaidCents: 50_000, paidDaysAgo: 2 });
    // Paid, then voided or reopened in QuickBooks: paid_at stays set, but it is no longer a win.
    await addInvoice(businessId, { number: "INV-VOIDED", status: "voided", amountCents: 30_000, amountPaidCents: 30_000, paidDaysAgo: 1 });
    await addInvoice(businessId, { number: "INV-REOPENED", status: "open", amountCents: 30_000, amountPaidCents: 12_000, paidDaysAgo: 3 });
    // Never paid: not a win.
    await addInvoice(businessId, { number: "INV-UNPAID", status: "overdue", amountCents: 70_000, amountPaidCents: 0, paidDaysAgo: null });
    // Another business's payment: never shown.
    await addInvoice(otherBusinessId, { number: "INV-ELSEWHERE", status: "paid", amountCents: 99_000, amountPaidCents: 99_000, paidDaysAgo: 0 });
  });

  afterAll(async () => {
    await prisma.invoice.deleteMany({ where: { business: { accountId } } });
    await prisma.customer.deleteMany({ where: { business: { accountId } } });
    await prisma.business.deleteMany({ where: { accountId } });
    await prisma.account.deleteMany({ where: { id: accountId } });
    await prisma.$disconnect();
  });

  it("shows the money actually paid on invoices that are still paid, newest first", async () => {
    const wins = await repo.listItems(businessId, 10);

    expect(wins.map((w) => [w.invoiceNumber, w.amountCents])).toEqual([
      ["INV-CREDIT", 90_000],
      ["INV-FULL", 50_000],
    ]);
  });

  it("Home's 'Paid this month' total adds up the same payments the rows list", async () => {
    const wins = await repo.listItems(businessId, 50);
    const monthStart = new Date(Date.UTC(NOW.getUTCFullYear(), NOW.getUTCMonth(), 1));
    const rowsThisMonth = wins
      .filter((w) => new Date(w.paidAt) >= monthStart)
      .reduce((sum, w) => sum + w.amountCents, 0);

    const total = await summary.getRecoveredForMonth(businessId, "UTC", 0);

    expect(total.totalCents).toBe(rowsThisMonth);
  });
});
