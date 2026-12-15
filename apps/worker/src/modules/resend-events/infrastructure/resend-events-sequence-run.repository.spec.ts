import { Test } from "@nestjs/testing";
import { PrismaClient } from "@nudge/database";
import { PRISMA_CLIENT } from "../../../common/database/database.module";
import {
  createTenantFixture,
  type TenantFixture,
} from "../../../common/testing/tenant-fixture";
import { PrismaResendEventsSequenceRunRepository } from "./resend-events-sequence-run.repository";

describe("PrismaResendEventsSequenceRunRepository (integration)", () => {
  let prisma: PrismaClient;
  let repo: PrismaResendEventsSequenceRunRepository;
  let fx: TenantFixture;

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
    const module = await Test.createTestingModule({
      providers: [
        PrismaResendEventsSequenceRunRepository,
        { provide: PRISMA_CLIENT, useValue: prisma },
      ],
    }).compile();
    repo = module.get(PrismaResendEventsSequenceRunRepository);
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

  const runOf = (id: string) => prisma.sequenceRun.findUniqueOrThrow({ where: { id } });

  describe("stopRun", () => {
    it("stops the run and sets completedAt", async () => {
      const run = await fx.mkRun(await fx.mkInvoice(fx.customerId), "active");

      await repo.stopRun(run, fx.businessId, "email_bounced");

      const after = await runOf(run);
      expect(after.status).toBe("stopped");
      expect(after.stoppedReason).toBe("email_bounced");
      expect(after.completedAt).not.toBeNull();
    });
  });

  describe("stopRun (live runs only, tenant-scoped)", () => {
    it("leaves a completed run untouched", async () => {
      const run = await fx.mkRun(await fx.mkInvoice(fx.customerId), "completed");
      await repo.stopRun(run, fx.businessId, "email_failed");
      expect((await runOf(run)).status).toBe("completed");
    });

    it("does not stop a run when the business id is another tenant's", async () => {
      const run = await fx.mkRun(await fx.mkInvoice(fx.customerId), "active");
      const other = await createTenantFixture(prisma);
      try {
        await repo.stopRun(run, other.businessId, "email_failed");
        expect((await runOf(run)).status).toBe("active");
      } finally {
        await other.cleanup();
      }
    });
  });

  describe("stopActiveRunsForCustomer", () => {
    it("stops active and paused runs across all of the customer's invoices, with completedAt", async () => {
      const active = await fx.mkRun(await fx.mkInvoice(fx.customerId), "active");
      const paused = await fx.mkRun(await fx.mkInvoice(fx.customerId), "paused");

      const count = await repo.stopActiveRunsForCustomer(
        fx.businessId,
        fx.customerId,
        "ap@globex.test",
        "email_bounced",
      );

      expect(count).toBe(2);
      for (const id of [active, paused]) {
        const after = await runOf(id);
        expect(after.status).toBe("stopped");
        expect(after.stoppedReason).toBe("email_bounced");
        expect(after.completedAt).not.toBeNull();
      }
    });

    it("leaves already stopped and completed runs untouched", async () => {
      const invoice = await fx.mkInvoice(fx.customerId);
      const stopped = await fx.mkRun(invoice, "stopped", "client_replied");
      const completed = await fx.mkRun(invoice, "completed");

      const count = await repo.stopActiveRunsForCustomer(
        fx.businessId,
        fx.customerId,
        "ap@globex.test",
        "email_bounced",
      );

      expect(count).toBe(0);
      expect((await runOf(stopped)).stoppedReason).toBe("client_replied");
      expect((await runOf(completed)).status).toBe("completed");
    });

    it("does not touch another customer's runs in the same business", async () => {
      const otherCustomer = await fx.mkCustomer("ap@globex.test");
      const otherRun = await fx.mkRun(await fx.mkInvoice(otherCustomer), "active");

      await repo.stopActiveRunsForCustomer(
        fx.businessId,
        fx.customerId,
        "ap@globex.test",
        "email_bounced",
      );

      expect((await runOf(otherRun)).status).toBe("active");
    });

    it("does not touch another business's runs, even with the same customer id passed", async () => {
      const other = await createTenantFixture(prisma, "ap@globex.test");
      try {
        const otherRun = await other.mkRun(await other.mkInvoice(other.customerId), "active");

        const count = await repo.stopActiveRunsForCustomer(
          fx.businessId,
          other.customerId,
          "ap@globex.test",
          "email_bounced",
        );

        expect(count).toBe(0);
        expect((await runOf(otherRun)).status).toBe("active");
      } finally {
        await other.cleanup();
      }
    });

    it("stops nothing once the customer's address no longer matches (late webhook after a fix)", async () => {
      const run = await fx.mkRun(await fx.mkInvoice(fx.customerId), "active");
      await prisma.customer.update({
        where: { id: fx.customerId },
        data: { contactEmail: "fixed@globex.test" },
      });

      const count = await repo.stopActiveRunsForCustomer(
        fx.businessId,
        fx.customerId,
        "ap@globex.test",
        "email_bounced",
      );

      expect(count).toBe(0);
      expect((await runOf(run)).status).toBe("active");
    });

    it("matches the address trimmed and case-insensitively on both sides", async () => {
      await prisma.customer.update({
        where: { id: fx.customerId },
        data: { contactEmail: "  Ap@Globex.test " },
      });
      const run = await fx.mkRun(await fx.mkInvoice(fx.customerId), "active");

      const count = await repo.stopActiveRunsForCustomer(
        fx.businessId,
        fx.customerId,
        " AP@GLOBEX.TEST",
        "spam_complaint",
      );

      expect(count).toBe(1);
      expect((await runOf(run)).stoppedReason).toBe("spam_complaint");
    });
  });
});
