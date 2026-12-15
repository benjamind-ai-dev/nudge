import { Test } from "@nestjs/testing";
import { PrismaClient } from "@nudge/database";
import { randomUUID } from "crypto";
import { PRISMA_CLIENT } from "../../../common/database/database.module";
import type { InboundReplyEntry } from "../domain/inbound-reply.repository";
import { PrismaInboundReplyRepository } from "./prisma-inbound-reply.repository";
import { PrismaResendEventsCustomerRepository } from "./resend-events-customer.repository";

describe("PrismaInboundReplyRepository (integration)", () => {
  let prisma: PrismaClient;
  let repo: PrismaInboundReplyRepository;

  let accountId: string;
  let businessId: string;
  let sequenceId: string;
  let runId: string;
  let messageId: string;

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
    const moduleRef = await Test.createTestingModule({
      providers: [PrismaInboundReplyRepository, { provide: PRISMA_CLIENT, useValue: prisma }],
    }).compile();
    repo = moduleRef.get(PrismaInboundReplyRepository);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    const account = await prisma.account.create({
      data: {
        name: "Acct",
        email: `inbound-${randomUUID()}@example.com`,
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
        senderName: "Sandra Owens",
        senderEmail: `sender-${randomUUID()}@example.com`,
        timezone: "UTC",
      },
    });
    businessId = business.id;
    const customer = await prisma.customer.create({
      data: {
        businessId,
        externalId: randomUUID(),
        provider: "qbo",
        companyName: "Midwest Plastics",
        contactName: "John Miller",
        contactEmail: "john@midwest.example.com",
      },
    });
    sequenceId = (await prisma.sequence.create({ data: { businessId, name: "Default" } })).id;
    const invoice = await prisma.invoice.create({
      data: {
        businessId,
        customerId: customer.id,
        externalId: randomUUID(),
        provider: "qbo",
        invoiceNumber: "INV-1",
        amountCents: 1000,
        balanceDueCents: 1000,
        currency: "USD",
        dueDate: new Date("2026-04-15T00:00:00Z"),
        status: "open",
        daysOverdue: 5,
      },
    });
    runId = (
      await prisma.sequenceRun.create({
        data: { invoiceId: invoice.id, sequenceId, status: "active", startedAt: new Date() },
      })
    ).id;
    messageId = (
      await prisma.message.create({
        data: {
          sequenceRunId: runId,
          invoiceId: invoice.id,
          customerId: customer.id,
          businessId,
          channel: "email",
          body: "Hi",
          status: "sent",
        },
      })
    ).id;
  });

  afterEach(async () => {
    await prisma.inboundReply.deleteMany({ where: { businessId } });
    await prisma.message.deleteMany({ where: { businessId } });
    await prisma.sequenceRun.deleteMany({ where: { sequenceId } });
    await prisma.invoice.deleteMany({ where: { businessId } });
    await prisma.sequence.deleteMany({ where: { businessId } });
    await prisma.customer.deleteMany({ where: { businessId } });
    await prisma.business.deleteMany({ where: { id: businessId } });
    await prisma.account.deleteMany({ where: { id: accountId } });
  });

  function entry(overrides: Partial<InboundReplyEntry> = {}): InboundReplyEntry {
    return {
      businessId,
      companyName: "Midwest Plastics",
      messageIds: [messageId],
      runIds: [runId],
      ...overrides,
    };
  }

  function commitInput(emailId: string, replyBody: string, entries = [entry()]) {
    return { emailId, replyBody, repliedAt: new Date(), stoppedReason: "client_replied", entries };
  }

  it("claims the email, records the reply and stops the run in one commit", async () => {
    expect(await repo.commit(commitInput(`re_${randomUUID()}`, "paying friday"))).toBe("committed");

    const message = await prisma.message.findFirstOrThrow({ where: { id: messageId, businessId } });
    expect(message.replyBody).toBe("paying friday");
    expect(message.repliedAt).not.toBeNull();
    const run = await prisma.sequenceRun.findUniqueOrThrow({ where: { id: runId } });
    expect(run.status).toBe("stopped");
    expect(run.stoppedReason).toBe("client_replied");
  });

  it("returns duplicate for the same email id and leaves the first reply untouched", async () => {
    const emailId = `re_${randomUUID()}`;
    await repo.commit(commitInput(emailId, "first"));

    expect(await repo.commit(commitInput(emailId, "second"))).toBe("duplicate");

    const message = await prisma.message.findFirstOrThrow({ where: { id: messageId, businessId } });
    expect(message.replyBody).toBe("first");
  });

  it("accepts a different email id with identical text (a real second reply)", async () => {
    const first = `re_${randomUUID()}`;
    const second = `re_${randomUUID()}`;
    await repo.commit(commitInput(first, "Thanks"));
    expect(await repo.commit(commitInput(second, "Thanks"))).toBe("committed");
  });

  it("keeps each reply's own text in inbound_replies while the message holds the latest", async () => {
    const first = `re_${randomUUID()}`;
    const second = `re_${randomUUID()}`;
    await repo.commit(commitInput(first, "first text"));
    await repo.commit(commitInput(second, "second text"));

    const rows = await prisma.inboundReply.findMany({ where: { businessId }, orderBy: { createdAt: "asc" } });
    expect(rows.map((r) => r.replyBody)).toEqual(["first text", "second text"]);
    const message = await prisma.message.findFirstOrThrow({ where: { id: messageId, businessId } });
    expect(message.replyBody).toBe("second text");
  });

  it("records whether a run was really stopped (false when none was active)", async () => {
    const stopped = `re_${randomUUID()}`;
    const already = `re_${randomUUID()}`;
    await repo.commit(commitInput(stopped, "x"));
    // The run is stopped now, so the second reply stops nothing.
    await repo.commit(commitInput(already, "y"));

    expect((await repo.findByEmailId(stopped))[0].sequenceStopped).toBe(true);
    expect((await repo.findByEmailId(already))[0].sequenceStopped).toBe(false);
  });

  it("lets only one of two concurrent deliveries win", async () => {
    const emailId = `re_${randomUUID()}`;

    const outcomes = await Promise.all([
      repo.commit(commitInput(emailId, "a")),
      repo.commit(commitInput(emailId, "b")),
    ]);

    expect(outcomes.sort()).toEqual(["committed", "duplicate"]);
    expect(await prisma.inboundReply.count({ where: { emailId, businessId } })).toBe(1);
  });

  it("rolls everything back when the transaction fails (no claim row left behind)", async () => {
    const emailId = `re_${randomUUID()}`;
    // Second entry's business does not exist: the FK violation aborts the whole commit.
    await expect(
      repo.commit(commitInput(emailId, "x", [entry(), entry({ businessId: randomUUID() })])),
    ).rejects.toThrow();

    expect(await repo.findByEmailId(emailId)).toEqual([]);
    const run = await prisma.sequenceRun.findUniqueOrThrow({ where: { id: runId } });
    expect(run.status).toBe("active");
  });

  it("tracks the alert separately: pending until marked, marking is idempotent", async () => {
    const emailId = `re_${randomUUID()}`;
    await repo.commit(commitInput(emailId, "x"));

    expect((await repo.findByEmailId(emailId))[0].alertSentAt).toBeNull();
    await repo.markAlertSent(emailId, businessId);
    await repo.markAlertSent(emailId, businessId);
    expect((await repo.findByEmailId(emailId))[0].alertSentAt).not.toBeNull();
  });

  describe("claimAlert", () => {
    it("lets only one of two concurrent claimers win", async () => {
      const emailId = `re_${randomUUID()}`;
      await repo.commit(commitInput(emailId, "x"));

      const results = await Promise.all([repo.claimAlert(emailId, businessId), repo.claimAlert(emailId, businessId)]);

      expect(results.sort()).toEqual([false, true]);
    });

    it("refuses a fresh claim, allows one after it expires, and refuses once sent", async () => {
      const emailId = `re_${randomUUID()}`;
      await repo.commit(commitInput(emailId, "x"));
      expect(await repo.claimAlert(emailId, businessId)).toBe(true);
      expect(await repo.claimAlert(emailId, businessId)).toBe(false);

      // The sender crashed 11 minutes ago.
      await prisma.inboundReply.updateMany({
        where: { emailId, businessId },
        data: { alertClaimedAt: new Date(Date.now() - 11 * 60 * 1000) },
      });
      expect(await repo.claimAlert(emailId, businessId)).toBe(true);

      await repo.markAlertSent(emailId, businessId);
      await prisma.inboundReply.updateMany({
        where: { emailId, businessId },
        data: { alertClaimedAt: new Date(Date.now() - 11 * 60 * 1000) },
      });
      expect(await repo.claimAlert(emailId, businessId)).toBe(false);
    });
  });

  it("releaseAlert hands the claim back until the alert is sent, then does nothing", async () => {
    const emailId = `re_${randomUUID()}`;
    await repo.commit(commitInput(emailId, "x"));

    expect(await repo.claimAlert(emailId, businessId)).toBe(true);
    await repo.releaseAlert(emailId, businessId);
    expect(await repo.claimAlert(emailId, businessId)).toBe(true);

    await repo.markAlertSent(emailId, businessId);
    await repo.releaseAlert(emailId, businessId);
    const row = await prisma.inboundReply.findFirstOrThrow({ where: { emailId, businessId } });
    expect(row.alertClaimedAt).not.toBeNull();
    expect(row.alertSentAt).not.toBeNull();
  });

  describe("latest sender lookup (customer repository)", () => {
    it("matches case-insensitively, and can be limited to given businesses", async () => {
      await prisma.message.update({
        where: { id: messageId },
        data: { recipientEmail: "John@Midwest.example.com", sentAt: new Date() },
      });
      const customers = new PrismaResendEventsCustomerRepository(prisma);

      const any = await customers.findLatestSenderForRecipient("john@midwest.example.com");
      expect(any).toEqual({ messageId, businessId, companyName: "Midwest Plastics" });
      expect(await customers.findLatestSenderForRecipient("john@midwest.example.com", [businessId])).toEqual(any);
      expect(await customers.findLatestSenderForRecipient("john@midwest.example.com", [randomUUID()])).toBeNull();
      expect(await customers.findLatestSenderForRecipient("nobody@example.com")).toBeNull();
    });
  });

  it("does not stop a run that is no longer active", async () => {
    await prisma.sequenceRun.update({ where: { id: runId }, data: { status: "paused", pausedReason: "manual_pause" } });

    await repo.commit(commitInput(`re_${randomUUID()}`, "x"));

    const run = await prisma.sequenceRun.findUniqueOrThrow({ where: { id: runId } });
    expect(run.status).toBe("paused");
  });
});
