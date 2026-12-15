import { Test } from "@nestjs/testing";
import { PrismaClient } from "@nudge/database";
import { PRISMA_CLIENT } from "../../../common/database/database.module";
import {
  createTenantFixture,
  type TenantFixture,
} from "../../../common/testing/tenant-fixture";
import { PrismaDaysRecalcRepository } from "./prisma-days-recalc.repository";

describe("PrismaDaysRecalcRepository.findInvoicesWithoutActiveSequenceRun (integration)", () => {
  let prisma: PrismaClient;
  let repo: PrismaDaysRecalcRepository;
  let fx: TenantFixture;

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
    const module = await Test.createTestingModule({
      providers: [
        PrismaDaysRecalcRepository,
        { provide: PRISMA_CLIENT, useValue: prisma },
      ],
    }).compile();
    repo = module.get(PrismaDaysRecalcRepository);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    fx = await createTenantFixture(prisma, "ap@globex.test");
  });

  afterEach(async () => {
    await fx.cleanup();
  });

  it("returns an invoice with no runs", async () => {
    const invoice = await fx.mkInvoice(fx.customerId);
    const rows = await repo.findInvoicesWithoutActiveSequenceRun([invoice]);
    expect(rows.map((r) => r.invoiceId)).toEqual([invoice]);
  });

  it("skips invoices with an active or paused run", async () => {
    const a = await fx.mkInvoice(fx.customerId);
    const b = await fx.mkInvoice(fx.customerId);
    await fx.mkRun(a, "active");
    await fx.mkRun(b, "paused");
    expect(await repo.findInvoicesWithoutActiveSequenceRun([a, b])).toEqual([]);
  });

  it.each(["email_bounced", "spam_complaint", "client_replied", "manual_stop"])(
    "skips invoices that have a run stopped for %s (the trigger will not pick them up)",
    async (reason) => {
      const invoice = await fx.mkInvoice(fx.customerId);
      await fx.mkRun(invoice, "stopped", reason);
      expect(await repo.findInvoicesWithoutActiveSequenceRun([invoice])).toEqual([]);
    },
  );

  it("skips an invoice whose run was paused after a failed send", async () => {
    const invoice = await fx.mkInvoice(fx.customerId);
    await fx.mkRun(invoice, "paused", "email_failed");
    expect(await repo.findInvoicesWithoutActiveSequenceRun([invoice])).toEqual([]);
  });

  it("still returns invoices whose run stopped because the payment arrived", async () => {
    const invoice = await fx.mkInvoice(fx.customerId);
    await fx.mkRun(invoice, "stopped", "payment_received");
    const rows = await repo.findInvoicesWithoutActiveSequenceRun([invoice]);
    expect(rows).toHaveLength(1);
  });

  it("skips invoices of a customer whose current address bounced", async () => {
    const older = await fx.mkInvoice(fx.customerId);
    const fresh = await fx.mkInvoice(fx.customerId);
    const run = await fx.mkRun(older, "completed");
    await fx.mkMessage({
      invoiceId: older,
      customerId: fx.customerId,
      sequenceRunId: run,
      status: "bounced",
      recipientEmail: "ap@globex.test",
    });

    expect(await repo.findInvoicesWithoutActiveSequenceRun([fresh])).toEqual([]);

    await prisma.customer.update({
      where: { id: fx.customerId },
      data: { contactEmail: "fixed@globex.test" },
    });
    expect(await repo.findInvoicesWithoutActiveSequenceRun([fresh])).toHaveLength(1);
  });
});
