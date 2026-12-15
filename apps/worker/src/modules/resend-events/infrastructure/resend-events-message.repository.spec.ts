import { Test } from "@nestjs/testing";
import { PrismaClient } from "@nudge/database";
import { PRISMA_CLIENT } from "../../../common/database/database.module";
import {
  createTenantFixture,
  type TenantFixture,
} from "../../../common/testing/tenant-fixture";
import { PrismaResendEventsMessageRepository } from "./resend-events-message.repository";

describe("PrismaResendEventsMessageRepository (integration)", () => {
  let prisma: PrismaClient;
  let repo: PrismaResendEventsMessageRepository;
  let fx: TenantFixture;

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
    const module = await Test.createTestingModule({
      providers: [
        PrismaResendEventsMessageRepository,
        { provide: PRISMA_CLIENT, useValue: prisma },
      ],
    }).compile();
    repo = module.get(PrismaResendEventsMessageRepository);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    fx = await createTenantFixture(prisma);
  });

  afterEach(async () => {
    await fx.cleanup();
  });

  async function mkMessage(status: string, isOwnerAlert = false) {
    const invoice = await fx.mkInvoice(fx.customerId);
    const run = await fx.mkRun(invoice, "active");
    const id = await fx.mkMessage({
      invoiceId: invoice,
      customerId: fx.customerId,
      sequenceRunId: run,
      status,
      recipientEmail: "ap@globex.test",
      isOwnerAlert,
    });
    await prisma.message.update({ where: { id }, data: { externalMessageId: `ext-${id}` } });
    return id;
  }

  const statusOf = async (id: string) =>
    (await prisma.message.findUniqueOrThrow({ where: { id } })).status;

  describe("updateStatus", () => {
    it("moves a sent message to delivered and reports the change", async () => {
      const id = await mkMessage("sent");
      expect(await repo.updateStatus(id, fx.businessId, "delivered")).toBe(true);
      expect(await statusOf(id)).toBe("delivered");
    });

    it("reports false when the message already has that status", async () => {
      const id = await mkMessage("delivered");
      expect(await repo.updateStatus(id, fx.businessId, "delivered")).toBe(false);
    });

    it.each(["bounced", "complained", "failed"])(
      "never moves a message out of %s (a late delivered cannot overwrite it)",
      async (terminal) => {
        const id = await mkMessage(terminal);
        expect(await repo.updateStatus(id, fx.businessId, "delivered")).toBe(false);
        expect(await statusOf(id)).toBe(terminal);
      },
    );

    it("throws for a message of another business", async () => {
      const id = await mkMessage("sent");
      const other = await createTenantFixture(prisma);
      try {
        await expect(repo.updateStatus(id, other.businessId, "delivered")).rejects.toThrow();
      } finally {
        await other.cleanup();
      }
    });
  });

  describe("findByExternalId", () => {
    it("returns the isOwnerAlert flag recorded at send time", async () => {
      const ownerAlert = await mkMessage("sent", true);
      const customerMsg = await mkMessage("sent", false);

      expect((await repo.findByExternalId(`ext-${ownerAlert}`))?.isOwnerAlert).toBe(true);
      expect((await repo.findByExternalId(`ext-${customerMsg}`))?.isOwnerAlert).toBe(false);
    });
  });
});
