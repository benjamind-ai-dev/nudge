import { Test } from "@nestjs/testing";
import { PrismaClient } from "@nudge/database";
import { PRISMA_CLIENT } from "../../../common/database/database.module";
import {
  createTenantFixture,
  type TenantFixture,
} from "../../../common/testing/tenant-fixture";
import type { RecordDeliveryProblemInput } from "../domain/resend-events-delivery-problem.repository";
import { PrismaResendEventsDeliveryProblemRepository } from "./resend-events-delivery-problem.repository";

describe("PrismaResendEventsDeliveryProblemRepository (integration)", () => {
  let prisma: PrismaClient;
  let repo: PrismaResendEventsDeliveryProblemRepository;
  let fx: TenantFixture;

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
    const module = await Test.createTestingModule({
      providers: [
        PrismaResendEventsDeliveryProblemRepository,
        { provide: PRISMA_CLIENT, useValue: prisma },
      ],
    }).compile();
    repo = module.get(PrismaResendEventsDeliveryProblemRepository);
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
  const messageOf = (id: string) => prisma.message.findUniqueOrThrow({ where: { id } });

  async function setup() {
    const invoice = await fx.mkInvoice(fx.customerId);
    const run = await fx.mkRun(invoice, "active");
    const message = await fx.mkMessage({
      invoiceId: invoice,
      customerId: fx.customerId,
      sequenceRunId: run,
      status: "sent",
      recipientEmail: "ap@globex.test",
    });
    return { invoice, run, message };
  }

  const bounce = (
    messageId: string,
    runId: string | null,
    over: Partial<RecordDeliveryProblemInput> = {},
  ): RecordDeliveryProblemInput => ({
    messageId,
    businessId: fx.businessId,
    problem: "bounced",
    customer: { customerId: fx.customerId, contactEmail: "ap@globex.test" },
    runId,
    runAction: "stop",
    reason: "email_bounced",
    ...over,
  });

  describe("customer-wide stop", () => {
    it("moves the message to bounced and stops all live runs (active and paused) with completedAt", async () => {
      const { run, message } = await setup();
      const paused = await fx.mkRun(await fx.mkInvoice(fx.customerId), "paused", "manual_pause");

      const outcome = await repo.record(bounce(message, run));

      expect(outcome).toEqual({ transitioned: true, customerWide: true, runsAffected: 2 });
      expect((await messageOf(message)).status).toBe("bounced");
      for (const id of [run, paused]) {
        const after = await runOf(id);
        expect(after.status).toBe("stopped");
        expect(after.stoppedReason).toBe("email_bounced");
        expect(after.completedAt).not.toBeNull();
      }
    });

    it("leaves stopped and completed runs, other customers and other businesses alone", async () => {
      const { run, message } = await setup();
      const invoice2 = await fx.mkInvoice(fx.customerId);
      const stopped = await fx.mkRun(invoice2, "stopped", "client_replied");
      const completed = await fx.mkRun(invoice2, "completed");
      const otherCustomer = await fx.mkCustomer("ap@globex.test");
      const otherRun = await fx.mkRun(await fx.mkInvoice(otherCustomer), "active");
      const otherBiz = await createTenantFixture(prisma, "ap@globex.test");
      try {
        const otherBizRun = await otherBiz.mkRun(await otherBiz.mkInvoice(otherBiz.customerId), "active");

        await repo.record(bounce(message, run));

        expect((await runOf(stopped)).stoppedReason).toBe("client_replied");
        expect((await runOf(completed)).status).toBe("completed");
        expect((await runOf(otherRun)).status).toBe("active");
        expect((await runOf(otherBizRun)).status).toBe("active");
      } finally {
        await otherBiz.cleanup();
      }
    });

    it("matches the customer's address trimmed and case-insensitively on both sides", async () => {
      const { run, message } = await setup();
      await prisma.customer.update({
        where: { id: fx.customerId },
        data: { contactEmail: "  Ap@Globex.test " },
      });

      const outcome = await repo.record(
        bounce(message, run, {
          customer: { customerId: fx.customerId, contactEmail: " AP@GLOBEX.TEST" },
        }),
      );

      expect(outcome.customerWide).toBe(true);
    });

    it("still stops the message's own run when its invoice moved to another customer", async () => {
      const { run, message } = await setup();
      const sibling = await fx.mkRun(await fx.mkInvoice(fx.customerId), "active");
      const moved = await fx.mkCustomer("other@globex.test");
      const movedInvoice = await fx.mkInvoice(moved);
      await prisma.sequenceRun.update({ where: { id: run }, data: { invoiceId: movedInvoice } });

      const outcome = await repo.record(bounce(message, run));

      expect(outcome.customerWide).toBe(true);
      expect(outcome.runsAffected).toBe(2);
      expect((await runOf(run)).status).toBe("stopped");
      expect((await runOf(sibling)).status).toBe("stopped");
    });

    it("falls back to stopping just the message's run when the customer's address has changed", async () => {
      const { run, message } = await setup();
      const otherRun = await fx.mkRun(await fx.mkInvoice(fx.customerId), "active");
      await prisma.customer.update({
        where: { id: fx.customerId },
        data: { contactEmail: "fixed@globex.test" },
      });

      const outcome = await repo.record(bounce(message, run));

      expect(outcome).toEqual({ transitioned: true, customerWide: false, runsAffected: 1 });
      expect((await runOf(run)).status).toBe("stopped");
      expect((await runOf(otherRun)).status).toBe("active");
    });

    it("does not touch a message's completed run in the fallback", async () => {
      const invoice = await fx.mkInvoice(fx.customerId);
      const run = await fx.mkRun(invoice, "completed");
      const message = await fx.mkMessage({
        invoiceId: invoice,
        customerId: fx.customerId,
        sequenceRunId: run,
        status: "sent",
        recipientEmail: "ap@globex.test",
      });

      await repo.record(bounce(message, run, { customer: null }));

      expect((await runOf(run)).status).toBe("completed");
    });
  });

  describe("idempotency and terminal statuses", () => {
    it("a retry (message already bounced) changes nothing, even runs started since", async () => {
      const { run, message } = await setup();
      await repo.record(bounce(message, run));
      const newRun = await fx.mkRun(await fx.mkInvoice(fx.customerId), "active");

      const outcome = await repo.record(bounce(message, run));

      expect(outcome).toEqual({ transitioned: false, customerWide: false, runsAffected: 0 });
      expect((await runOf(newRun)).status).toBe("active");
    });

    it.each(["bounced", "complained", "failed"])(
      "does not move a message out of %s",
      async (terminal) => {
        const { run, message } = await setup();
        await prisma.message.update({ where: { id: message }, data: { status: terminal } });

        const outcome = await repo.record(bounce(message, run, { problem: "complained" }));

        expect(outcome.transitioned).toBe(false);
        expect((await messageOf(message)).status).toBe(terminal);
        expect((await runOf(run)).status).toBe("active");
      },
    );

    it("is all or nothing: if the run change fails, the status stays as it was", async () => {
      const { run, message } = await setup();

      await expect(
        repo.record(bounce(message, run, { reason: "not_a_valid_reason" })),
      ).rejects.toThrow();

      expect((await messageOf(message)).status).toBe("sent");
      expect((await runOf(run)).status).toBe("active");
    });

    it("does not touch another business's message", async () => {
      const { run, message } = await setup();
      const other = await createTenantFixture(prisma);
      try {
        const outcome = await repo.record(bounce(message, run, { businessId: other.businessId }));
        expect(outcome.transitioned).toBe(false);
        expect((await messageOf(message)).status).toBe("sent");
      } finally {
        await other.cleanup();
      }
    });
  });

  describe("failed send", () => {
    it("pauses only that message's active run with the given reason", async () => {
      const { run, message } = await setup();
      const sibling = await fx.mkRun(await fx.mkInvoice(fx.customerId), "active");

      const outcome = await repo.record(
        bounce(message, run, {
          problem: "failed",
          customer: null,
          runAction: "pause",
          reason: "email_failed",
        }),
      );

      expect(outcome.transitioned).toBe(true);
      const after = await runOf(run);
      expect(after.status).toBe("paused");
      expect(after.pausedReason).toBe("email_failed");
      expect((await runOf(sibling)).status).toBe("active");
      expect((await messageOf(message)).status).toBe("failed");
    });
  });

  describe("owner-alert message", () => {
    it("only marks the message when no customer or run is passed", async () => {
      const invoice = await fx.mkInvoice(fx.customerId);
      const run = await fx.mkRun(invoice, "active");
      const message = await fx.mkMessage({
        invoiceId: invoice,
        customerId: fx.customerId,
        sequenceRunId: run,
        status: "sent",
        recipientEmail: "sender@acme.test",
        isOwnerAlert: true,
      });

      const outcome = await repo.record(bounce(message, null, { customer: null }));

      expect(outcome.transitioned).toBe(true);
      expect((await messageOf(message)).status).toBe("bounced");
      expect((await runOf(run)).status).toBe("active");
    });
  });
});
