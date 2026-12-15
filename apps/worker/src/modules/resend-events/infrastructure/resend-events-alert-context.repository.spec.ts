import { Test } from "@nestjs/testing";
import { PrismaClient } from "@nudge/database";
import { PRISMA_CLIENT } from "../../../common/database/database.module";
import {
  createTenantFixture,
  type TenantFixture,
} from "../../../common/testing/tenant-fixture";
import { PrismaResendEventsAlertContextRepository } from "./resend-events-alert-context.repository";

describe("PrismaResendEventsAlertContextRepository (integration)", () => {
  let prisma: PrismaClient;
  let repo: PrismaResendEventsAlertContextRepository;
  let fx: TenantFixture;

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
    const module = await Test.createTestingModule({
      providers: [
        PrismaResendEventsAlertContextRepository,
        { provide: PRISMA_CLIENT, useValue: prisma },
      ],
    }).compile();
    repo = module.get(PrismaResendEventsAlertContextRepository);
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

  async function mkMessage(balanceDueCents = 12_345) {
    const invoiceId = await fx.mkInvoice(fx.customerId, { balanceDueCents });
    const runId = await fx.mkRun(invoiceId, "active");
    const messageId = await fx.mkMessage({
      invoiceId,
      customerId: fx.customerId,
      sequenceRunId: runId,
      status: "sent",
      recipientEmail: "ap@globex.test",
    });
    return { invoiceId, messageId };
  }

  it("returns the customer, invoice number, balance due, recipient and the business's own addresses", async () => {
    const { invoiceId, messageId } = await mkMessage();
    const invoice = await prisma.invoice.findUniqueOrThrow({ where: { id: invoiceId } });

    const context = await repo.findForMessage(messageId, fx.businessId);

    expect(context).toEqual({
      customerId: fx.customerId,
      customerName: "Acme",
      invoiceNumber: invoice.invoiceNumber,
      amountDueCents: 12_345,
      recipientEmail: "ap@globex.test",
      businessAddresses: ["s@example.com", expect.stringMatching(/^t-.*@example\.com$/)],
    });
  });

  it("returns null for another business's id (tenant scope)", async () => {
    const { messageId } = await mkMessage();
    const other = await createTenantFixture(prisma);
    try {
      expect(await repo.findForMessage(messageId, other.businessId)).toBeNull();
    } finally {
      await other.cleanup();
    }
  });
});
