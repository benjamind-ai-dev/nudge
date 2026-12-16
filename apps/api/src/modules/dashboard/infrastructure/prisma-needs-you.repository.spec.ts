import { Test } from "@nestjs/testing";
import { PrismaClient } from "@nudge/database";
import { randomUUID } from "crypto";
import { PRISMA_CLIENT } from "../../../common/database/database.module";
import { PrismaNeedsYouRepository } from "./prisma-needs-you.repository";
import type { MarkHandledResult } from "../domain/needs-you.repository";

// Wed 16 Dec 2026, 15:00 UTC. "Today" for due dates is 16 Dec (UTC).
const NOW = new Date("2026-12-16T15:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY_MS);
const IN_TEN_DAYS = new Date(NOW.getTime() + 10 * DAY_MS);

describe("PrismaNeedsYouRepository (integration)", () => {
  let prisma: PrismaClient;
  let repo: PrismaNeedsYouRepository;
  const accountIds: string[] = [];

  interface Biz {
    businessId: string;
    sequenceId: string;
    emailStepId: string;
    alertStepId: string;
  }

  async function seedBusiness(connectionStatus = "connected"): Promise<Biz> {
    const account = await prisma.account.create({
      data: {
        name: "Needs You",
        email: `needs-you-${randomUUID()}@example.com`,
        plan: "starter",
        status: "active",
        maxBusinesses: 1,
      },
    });
    accountIds.push(account.id);
    const business = await prisma.business.create({
      data: {
        accountId: account.id,
        name: "Needs You Business",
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
        tokenExpiresAt: IN_TEN_DAYS,
        status: connectionStatus,
        lastSyncedAt: daysAgo(1),
      },
    });
    const sequence = await prisma.sequence.create({
      data: { businessId: business.id, name: "Default", isActive: true },
    });
    const emailStep = await prisma.sequenceStep.create({
      data: {
        sequenceId: sequence.id,
        stepOrder: 1,
        delayDays: 0,
        channel: "email",
        bodyTemplate: "Hi",
      },
    });
    const alertStep = await prisma.sequenceStep.create({
      data: {
        sequenceId: sequence.id,
        stepOrder: 2,
        delayDays: 14,
        channel: "email",
        bodyTemplate: "Call them",
        isOwnerAlert: true,
      },
    });
    return {
      businessId: business.id,
      sequenceId: sequence.id,
      emailStepId: emailStep.id,
      alertStepId: alertStep.id,
    };
  }

  async function addCustomer(
    b: Biz,
    companyName: string,
    contactEmail: string | null = null,
  ): Promise<string> {
    const c = await prisma.customer.create({
      data: {
        businessId: b.businessId,
        externalId: randomUUID(),
        provider: "quickbooks",
        companyName,
        contactEmail,
      },
    });
    return c.id;
  }

  async function addInvoice(
    b: Biz,
    customerId: string,
    opts: {
      number: string;
      balanceCents: number;
      dueDate: Date;
      status?: string;
    },
  ): Promise<string> {
    const inv = await prisma.invoice.create({
      data: {
        businessId: b.businessId,
        customerId,
        externalId: randomUUID(),
        provider: "quickbooks",
        invoiceNumber: opts.number,
        amountCents: opts.balanceCents,
        balanceDueCents: opts.balanceCents,
        dueDate: opts.dueDate,
        status: opts.status ?? "open",
      },
    });
    return inv.id;
  }

  async function addRun(
    b: Biz,
    invoiceId: string,
    status = "completed",
  ): Promise<string> {
    const run = await prisma.sequenceRun.create({
      data: {
        invoiceId,
        sequenceId: b.sequenceId,
        status,
        startedAt: daysAgo(20),
      },
    });
    return run.id;
  }

  /** Clicks "Mark handled" on a row as Home showed it: sends the row's time. */
  async function handle(
    businessId: string,
    messageId: string,
  ): Promise<MarkHandledResult> {
    const row = (await repo.list(businessId, NOW, 50)).items.find(
      (i) => i.id === messageId,
    );
    const shown =
      row?.type === "reply"
        ? row.repliedAt
        : row?.type === "call"
          ? row.alertedAt
          : NOW.toISOString();
    return repo.markHandled(businessId, messageId, new Date(shown));
  }

  async function addMessage(
    b: Biz,
    opts: {
      runId: string;
      invoiceId: string;
      customerId: string;
      stepId: string;
      to?: string;
      status?: string;
      isOwnerAlert?: boolean;
      repliedAt?: Date;
      replyBody?: string;
      sentAt?: Date;
      handledAt?: Date;
      channel?: string;
    },
  ): Promise<string> {
    const m = await prisma.message.create({
      data: {
        sequenceRunId: opts.runId,
        sequenceStepId: opts.stepId,
        invoiceId: opts.invoiceId,
        customerId: opts.customerId,
        businessId: b.businessId,
        channel: opts.channel ?? "email",
        recipientEmail: opts.to ?? null,
        isOwnerAlert: opts.isOwnerAlert ?? false,
        body: "Hi",
        status: opts.status ?? "sent",
        sentAt: opts.sentAt ?? daysAgo(5),
        repliedAt: opts.repliedAt ?? null,
        replyBody: opts.replyBody ?? null,
        handledAt: opts.handledAt ?? null,
      },
    });
    return m.id;
  }

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
    const moduleRef = await Test.createTestingModule({
      providers: [
        PrismaNeedsYouRepository,
        { provide: PRISMA_CLIENT, useValue: prisma },
      ],
    }).compile();
    repo = moduleRef.get(PrismaNeedsYouRepository);
  });

  afterAll(async () => {
    for (const accountId of accountIds) {
      const where = { business: { accountId } };
      await prisma.message.deleteMany({ where });
      await prisma.sequenceRun.deleteMany({ where: { invoice: where } });
      await prisma.invoice.deleteMany({ where });
      await prisma.sequenceStep.deleteMany({ where: { sequence: where } });
      await prisma.sequence.deleteMany({ where });
      await prisma.customer.deleteMany({ where });
      await prisma.connection.deleteMany({ where });
      await prisma.business.deleteMany({ where: { accountId } });
      await prisma.account.deleteMany({ where: { id: accountId } });
    }
    await prisma.$disconnect();
  });

  it("counts every row even when a section has more rows than the limit", async () => {
    const b = await seedBusiness();
    const harbor = await addCustomer(b, "Harbor Foods");
    for (const n of [1, 2, 3]) {
      await addInvoice(b, harbor, {
        number: `DSP-${n}`,
        balanceCents: 100,
        dueDate: daysAgo(5),
        status: "disputed",
      });
    }
    const result = await repo.list(b.businessId, NOW, 2);
    expect(result.total).toBe(3);
    expect(result.items.map((i) => i.type)).toEqual(["disputed", "disputed"]);
  });

  it("lists a call even when the alert email to the owner bounced, and skips disputes with nothing owed", async () => {
    const b = await seedBusiness();
    const kite = await addCustomer(b, "Kite Studio");
    const inv = await addInvoice(b, kite, {
      number: "INV-K",
      balanceCents: 5_000,
      dueDate: IN_TEN_DAYS,
    });
    const run = await addRun(b, inv);
    await addMessage(b, {
      runId: run,
      invoiceId: inv,
      customerId: kite,
      stepId: b.alertStepId,
      to: "owner@test",
      isOwnerAlert: true,
      status: "bounced",
    });
    await addInvoice(b, kite, {
      number: "DSP-0",
      balanceCents: 0,
      dueDate: daysAgo(5),
      status: "disputed",
    });

    const types = (await repo.list(b.businessId, NOW, 10)).items.map(
      (i) => i.type,
    );
    expect(types).toEqual(["call"]);
  });

  it("only asks to reconnect the business's current accounting provider", async () => {
    const b = await seedBusiness();
    // An old Xero connection left in error after the business moved to QuickBooks.
    await prisma.connection.create({
      data: {
        businessId: b.businessId,
        provider: "xero",
        accessToken: "enc",
        refreshToken: "enc",
        tokenExpiresAt: IN_TEN_DAYS,
        status: "error",
      },
    });
    expect(
      (await repo.list(b.businessId, NOW, 10)).items.some(
        (i) => i.type === "disconnected",
      ),
    ).toBe(false);
  });

  it("is empty for a new account, and says it is new until a follow-up was ever started", async () => {
    const b = await seedBusiness();
    const customer = await addCustomer(b, "Pine & Co");
    await addInvoice(b, customer, {
      number: "NOT-DUE",
      balanceCents: 10_000,
      dueDate: IN_TEN_DAYS,
    });

    expect(await repo.list(b.businessId, NOW, 10)).toEqual({
      items: [],
      total: 0,
      isNewAccount: true,
    });

    const inv = await addInvoice(b, customer, {
      number: "FOLLOWED",
      balanceCents: 10_000,
      dueDate: IN_TEN_DAYS,
    });
    await addRun(b, inv, "active");
    expect((await repo.list(b.businessId, NOW, 10)).isNewAccount).toBe(false);
  });

  describe("a business with one of everything", () => {
    let b: Biz;
    const ids: Record<string, string> = {};

    beforeAll(async () => {
      b = await seedBusiness("expired");

      // OVERDUE: two overdue invoices nobody follows up ($1,200.50 + $300.25), oldest 21 days late.
      const harbor = await addCustomer(b, "Harbor Foods");
      await addInvoice(b, harbor, {
        number: "OD-21",
        balanceCents: 120_050,
        dueDate: new Date("2026-11-25T00:00:00Z"),
      });
      await addInvoice(b, harbor, {
        number: "OD-6",
        balanceCents: 30_025,
        dueDate: new Date("2026-12-10T00:00:00Z"),
      });
      // Overdue but followed up (active run): not in the OVERDUE row.
      const chased = await addInvoice(b, harbor, {
        number: "OD-CHASED",
        balanceCents: 99_900,
        dueDate: daysAgo(30),
      });
      await addRun(b, chased, "active");

      // REPLY: Acme replied twice on one invoice → one row, the latest reply.
      const acme = await addCustomer(b, "Acme Co", "ap@acme.test");
      const acmeInv = await addInvoice(b, acme, {
        number: "INV-1001",
        balanceCents: 50_000,
        dueDate: IN_TEN_DAYS,
      });
      const acmeRun = await addRun(b, acmeInv);
      await addMessage(b, {
        runId: acmeRun,
        invoiceId: acmeInv,
        customerId: acme,
        stepId: b.emailStepId,
        to: "ap@acme.test",
        repliedAt: daysAgo(3),
        replyBody: "Who is this?",
      });
      // A handled reply on another invoice: gone.
      const doneInv = await addInvoice(b, acme, {
        number: "INV-1002",
        balanceCents: 5_000,
        dueDate: IN_TEN_DAYS,
      });
      const doneRun = await addRun(b, doneInv);
      await addMessage(b, {
        runId: doneRun,
        invoiceId: doneInv,
        customerId: acme,
        stepId: b.emailStepId,
        to: "ap@acme.test",
        repliedAt: daysAgo(2),
        replyBody: "Paid already",
        handledAt: daysAgo(1),
      });
      const acmeRun2 = await addRun(b, acmeInv);
      ids.acmeNew = await addMessage(b, {
        runId: acmeRun2,
        invoiceId: acmeInv,
        customerId: acme,
        stepId: b.emailStepId,
        to: "ap@acme.test",
        repliedAt: daysAgo(1),
        replyBody: "We'll pay on Friday",
      });

      // EMAIL PROBLEM: Bolt's current address bounced. Kite's bounced address was since changed: no row.
      const bolt = await addCustomer(b, "Bolt Inc", "ap@bolt.test");
      const boltInv = await addInvoice(b, bolt, {
        number: "INV-2001",
        balanceCents: 7_000,
        dueDate: IN_TEN_DAYS,
      });
      const boltRun = await addRun(b, boltInv);
      await addMessage(b, {
        runId: boltRun,
        invoiceId: boltInv,
        customerId: bolt,
        stepId: b.emailStepId,
        to: "AP@bolt.test ",
        status: "bounced",
      });
      const kite = await addCustomer(b, "Kite Studio", "new@kite.test");
      const kiteInv = await addInvoice(b, kite, {
        number: "INV-3001",
        balanceCents: 420_000,
        dueDate: IN_TEN_DAYS,
      });
      const kiteRun = await addRun(b, kiteInv);
      await addMessage(b, {
        runId: kiteRun,
        invoiceId: kiteInv,
        customerId: kite,
        stepId: b.emailStepId,
        to: "old@kite.test",
        status: "bounced",
      });

      // CALL: the owner alert fired on Kite's unpaid invoice ($4,200). An alert on a paid invoice and a handled one: no row.
      ids.kiteAlert = await addMessage(b, {
        runId: kiteRun,
        invoiceId: kiteInv,
        customerId: kite,
        stepId: b.alertStepId,
        to: "owner@test",
        isOwnerAlert: true,
        sentAt: daysAgo(2),
      });
      const paidInv = await addInvoice(b, kite, {
        number: "INV-3002",
        balanceCents: 0,
        dueDate: daysAgo(40),
        status: "paid",
      });
      const paidRun = await addRun(b, paidInv);
      await addMessage(b, {
        runId: paidRun,
        invoiceId: paidInv,
        customerId: kite,
        stepId: b.alertStepId,
        to: "owner@test",
        isOwnerAlert: true,
      });
      const handledInv = await addInvoice(b, kite, {
        number: "INV-3003",
        balanceCents: 1_000,
        dueDate: IN_TEN_DAYS,
      });
      const handledRun = await addRun(b, handledInv);
      await addMessage(b, {
        runId: handledRun,
        invoiceId: handledInv,
        customerId: kite,
        stepId: b.alertStepId,
        to: "owner@test",
        isOwnerAlert: true,
        handledAt: daysAgo(1),
      });

      // DISPUTED: Harbor disputed INV-1051 ($880).
      await addInvoice(b, harbor, {
        number: "INV-1051",
        balanceCents: 88_000,
        dueDate: daysAgo(10),
        status: "disputed",
      });

      // Another business's reply, alert and overdue invoice never show here.
      const other = await seedBusiness();
      const otherCustomer = await addCustomer(
        other,
        "Elsewhere Ltd",
        "x@else.test",
      );
      const otherInv = await addInvoice(other, otherCustomer, {
        number: "ELSE-1",
        balanceCents: 1,
        dueDate: daysAgo(99),
      });
      const otherRun = await addRun(other, otherInv);
      await addMessage(other, {
        runId: otherRun,
        invoiceId: otherInv,
        customerId: otherCustomer,
        stepId: other.emailStepId,
        to: "x@else.test",
        repliedAt: daysAgo(1),
        replyBody: "nope",
      });
    });

    it("lists the 6 kinds in order, each with what its row shows", async () => {
      const result = await repo.list(b.businessId, NOW, 10);

      expect(result.items.map((i) => i.type)).toEqual([
        "disconnected",
        "reply",
        "overdue",
        "email_problem",
        "call",
        "disputed",
      ]);
      expect(result.total).toBe(6);
      expect(result.isNewAccount).toBe(false);

      const [disconnected, reply, overdue, emailProblem, call, disputed] =
        result.items;
      expect(disconnected).toEqual({
        type: "disconnected",
        id: expect.any(String),
        provider: "quickbooks",
      });
      expect(reply).toEqual({
        type: "reply",
        id: ids.acmeNew,
        invoiceId: expect.any(String),
        invoiceNumber: "INV-1001",
        customerName: "Acme Co",
        customerEmail: "ap@acme.test",
        replyText: "We'll pay on Friday",
        repliedAt: daysAgo(1).toISOString(),
      });
      expect(overdue).toEqual({
        type: "overdue",
        id: "overdue",
        count: 2,
        totalCents: 150_075,
        oldestDaysOverdue: 21,
      });
      expect(emailProblem).toMatchObject({
        type: "email_problem",
        customerName: "Bolt Inc",
        email: "ap@bolt.test",
        problem: "bounced",
      });
      expect(call).toMatchObject({
        type: "call",
        id: ids.kiteAlert,
        invoiceNumber: "INV-3001",
        customerName: "Kite Studio",
        balanceDueCents: 420_000,
      });
      expect(disputed).toEqual({
        type: "disputed",
        id: expect.any(String),
        invoiceId: expect.any(String),
        invoiceNumber: "INV-1051",
        customerName: "Harbor Foods",
        balanceDueCents: 88_000,
      });
    });

    it("returns the first rows up to the limit, with the full total", async () => {
      const result = await repo.list(b.businessId, NOW, 2);
      expect(result.items.map((i) => i.type)).toEqual([
        "disconnected",
        "reply",
      ]);
      expect(result.total).toBe(6);
    });
  });

  describe("marking handled", () => {
    /** A fresh business with two replies on one invoice and an owner alert, per test. */
    async function seedHandled() {
      const b = await seedBusiness();
      const acme = await addCustomer(b, "Acme Co", "ap@acme.test");
      const inv = await addInvoice(b, acme, {
        number: "INV-1001",
        balanceCents: 50_000,
        dueDate: IN_TEN_DAYS,
      });
      const run1 = await addRun(b, inv);
      const run2 = await addRun(b, inv);
      const oldReply = await addMessage(b, {
        runId: run1,
        invoiceId: inv,
        customerId: acme,
        stepId: b.emailStepId,
        to: "ap@acme.test",
        repliedAt: daysAgo(3),
        replyBody: "Who is this?",
      });
      const newReply = await addMessage(b, {
        runId: run2,
        invoiceId: inv,
        customerId: acme,
        stepId: b.emailStepId,
        to: "ap@acme.test",
        repliedAt: daysAgo(1),
        replyBody: "Friday",
      });
      const alert = await addMessage(b, {
        runId: run1,
        invoiceId: inv,
        customerId: acme,
        stepId: b.alertStepId,
        to: "owner@test",
        isOwnerAlert: true,
      });
      const plain = await addMessage(b, {
        runId: run2,
        invoiceId: inv,
        customerId: acme,
        stepId: b.alertStepId,
        to: "ap@acme.test",
        channel: "sms",
      });
      return { b, oldReply, newReply, alert, plain };
    }

    it("marks a reply handled: the invoice's earlier replies go with it", async () => {
      const { b, oldReply, newReply } = await seedHandled();
      expect(await handle(b.businessId, newReply)).toBe("handled");

      expect(
        (await repo.list(b.businessId, NOW, 10)).items.some(
          (i) => i.type === "reply",
        ),
      ).toBe(false);
      expect(
        (await prisma.message.findUniqueOrThrow({ where: { id: oldReply } }))
          .handledAt,
      ).not.toBeNull();
    });

    it("shows a newer reply even when the worker's clock runs behind the database's", async () => {
      const { b, newReply } = await seedHandled();
      await handle(b.businessId, newReply);
      // The worker stamps the next reply 1 s after the handled one: still in
      // the past by the database's clock, but newer than what was handled.
      const later = new Date(daysAgo(1).getTime() + 1_000);
      await prisma.message.update({
        where: { id: newReply },
        data: { repliedAt: later, replyBody: "Actually Monday" },
      });

      const replies = (await repo.list(b.businessId, NOW, 10)).items.filter(
        (i) => i.type === "reply",
      );
      expect(replies.map((r) => r.id)).toEqual([newReply]);
    });

    it("keeps two customers' replies apart even with the same time and text", async () => {
      const b = await seedBusiness();
      const same = { repliedAt: daysAgo(1), replyBody: "" };
      const ids: string[] = [];
      for (const [name, email] of [
        ["Acme Co", "ap@acme.test"],
        ["Kite Studio", "ap@kite.test"],
      ]) {
        const c = await addCustomer(b, name, email);
        const inv = await addInvoice(b, c, {
          number: `INV-${name}`,
          balanceCents: 1_000,
          dueDate: IN_TEN_DAYS,
        });
        const run = await addRun(b, inv);
        ids.push(
          await addMessage(b, {
            runId: run,
            invoiceId: inv,
            customerId: c,
            stepId: b.emailStepId,
            to: email,
            ...same,
          }),
        );
      }

      expect(
        (await repo.list(b.businessId, NOW, 10)).items.filter(
          (i) => i.type === "reply",
        ),
      ).toHaveLength(2);
      await handle(b.businessId, ids[0]);
      const left = (await repo.list(b.businessId, NOW, 10)).items.filter(
        (i) => i.type === "reply",
      );
      expect(left.map((r) => r.id)).toEqual([ids[1]]);
    });

    it("leaves open a reply that arrived after Home showed the row", async () => {
      const { b, newReply } = await seedHandled();
      const shown = (await repo.list(b.businessId, NOW, 10)).items.find(
        (i) => i.id === newReply,
      );
      if (shown?.type !== "reply") throw new Error("reply row expected");
      // The customer writes again on the same email before the owner clicks.
      await prisma.message.update({
        where: { id: newReply },
        data: { repliedAt: daysAgo(0.5), replyBody: "Actually Monday" },
      });

      expect(
        await repo.markHandled(
          b.businessId,
          newReply,
          new Date(shown.repliedAt),
        ),
      ).toBe("changed");

      const replies = (await repo.list(b.businessId, NOW, 10)).items.filter(
        (i) => i.type === "reply",
      );
      expect(
        replies.map((r) => (r.type === "reply" ? r.replyText : "")),
      ).toEqual(["Actually Monday"]);
    });

    it("leaves open an alert that fired after Home showed the call row", async () => {
      const { b, alert } = await seedHandled();
      const shown = (await repo.list(b.businessId, NOW, 10)).items.find(
        (i) => i.id === alert,
      );
      if (shown?.type !== "call") throw new Error("call row expected");
      const msg = await prisma.message.findUniqueOrThrow({
        where: { id: alert },
      });
      const newer = await addMessage(b, {
        runId: await addRun(b, msg.invoiceId),
        invoiceId: msg.invoiceId,
        customerId: msg.customerId,
        stepId: b.alertStepId,
        to: "owner@test",
        isOwnerAlert: true,
        sentAt: daysAgo(0.5),
      });

      expect(
        await repo.markHandled(b.businessId, alert, new Date(shown.alertedAt)),
      ).toBe("handled");

      // A wrong or stale time from the page can't reach past the clicked alert.
      expect(await repo.markHandled(b.businessId, alert, NOW)).toBe("handled");
      expect(
        (await repo.list(b.businessId, NOW, 10)).items
          .filter((i) => i.type === "call")
          .map((c) => c.id),
      ).toEqual([newer]);

      const calls = (await repo.list(b.businessId, NOW, 10)).items.filter(
        (i) => i.type === "call",
      );
      expect(calls.map((c) => c.id)).toEqual([newer]);
    });

    it("marks a call handled, and keeps the first time when marked twice", async () => {
      const { b, alert } = await seedHandled();
      expect(await handle(b.businessId, alert)).toBe("handled");
      const first = (
        await prisma.message.findUniqueOrThrow({ where: { id: alert } })
      ).handledAt;
      expect(first).not.toBeNull();
      expect(await handle(b.businessId, alert)).toBe("handled");

      expect(
        (await prisma.message.findUniqueOrThrow({ where: { id: alert } }))
          .handledAt,
      ).toEqual(first);
      expect(
        (await repo.list(b.businessId, NOW, 10)).items.some(
          (i) => i.type === "call",
        ),
      ).toBe(false);
    });

    it("brings a reply back when the customer replies again after it was handled", async () => {
      const { b, newReply } = await seedHandled();
      await handle(b.businessId, newReply);
      // The worker records a new reply on the same message (same thread).
      const later = new Date(NOW.getTime() + DAY_MS);
      await prisma.message.update({
        where: { id: newReply },
        data: { repliedAt: later, replyBody: "We dispute the amount" },
      });

      const reply = (await repo.list(b.businessId, later, 10)).items.find(
        (i) => i.type === "reply",
      );
      expect(reply).toMatchObject({
        id: newReply,
        replyText: "We dispute the amount",
      });
    });

    it("clears every call alert on the invoice, whichever one is shown", async () => {
      const { b, alert } = await seedHandled();
      const shown = await prisma.message.findUniqueOrThrow({
        where: { id: alert },
      });
      // A second alert on the same invoice, created later but sent earlier than the shown one.
      const run3 = await addRun(b, shown.invoiceId);
      const other = await addMessage(b, {
        runId: run3,
        invoiceId: shown.invoiceId,
        customerId: shown.customerId,
        stepId: b.alertStepId,
        to: "owner@test",
        isOwnerAlert: true,
        sentAt: daysAgo(9),
      });

      expect(await handle(b.businessId, alert)).toBe("handled");
      expect(
        (await prisma.message.findUniqueOrThrow({ where: { id: other } }))
          .handledAt,
      ).not.toBeNull();
      expect(
        (await repo.list(b.businessId, NOW, 10)).items.some(
          (i) => i.type === "call",
        ),
      ).toBe(false);
    });

    it("refuses an alert Home doesn't show (not sent yet, or the invoice is paid)", async () => {
      const { b, alert } = await seedHandled();
      await prisma.message.update({
        where: { id: alert },
        data: { status: "queued" },
      });
      expect(await handle(b.businessId, alert)).toBe("not_found");

      const paid = await seedHandled();
      const inv = (
        await prisma.message.findUniqueOrThrow({ where: { id: paid.alert } })
      ).invoiceId;
      await prisma.invoice.update({
        where: { id: inv },
        data: { status: "paid", balanceDueCents: 0 },
      });
      expect(await handle(paid.b.businessId, paid.alert)).toBe("not_found");
    });

    it("never shows the owner's own reply to an alert email as a customer reply", async () => {
      const { b, alert } = await seedHandled();
      // The owner replies to the alert email after the reply rows were handled.
      const later = new Date(NOW.getTime() + DAY_MS);
      await prisma.message.update({
        where: { id: alert },
        data: { repliedAt: later, replyBody: "Noted, will call" },
      });

      const replies = (await repo.list(b.businessId, later, 10)).items.filter(
        (i) => i.type === "reply",
      );
      expect(replies.map((r) => r.id)).not.toContain(alert);
    });

    it("shows one untagged reply that landed on several invoices as one row, and handles it once", async () => {
      const b = await seedBusiness();
      const acme = await addCustomer(b, "Acme Co", "ap@acme.test");
      const sameReply = {
        repliedAt: daysAgo(1),
        replyBody: "Paying all three Friday",
      };
      const ids: string[] = [];
      for (const n of [1, 2, 3]) {
        const inv = await addInvoice(b, acme, {
          number: `INV-${n}`,
          balanceCents: 1_000,
          dueDate: IN_TEN_DAYS,
        });
        const run = await addRun(b, inv);
        ids.push(
          await addMessage(b, {
            runId: run,
            invoiceId: inv,
            customerId: acme,
            stepId: b.emailStepId,
            to: "ap@acme.test",
            ...sameReply,
          }),
        );
      }

      const before = await repo.list(b.businessId, NOW, 10);
      expect(before.items.filter((i) => i.type === "reply")).toHaveLength(1);
      expect(before.total).toBe(1);

      const shown = before.items[0].id;
      expect(await handle(b.businessId, shown)).toBe("handled");
      const handled = await prisma.message.findMany({
        where: { id: { in: ids } },
        select: { handledAt: true },
      });
      expect(handled.every((m) => m.handledAt !== null)).toBe(true);
    });

    it("clears older replies on every invoice the email landed on, so none pops up after", async () => {
      const b = await seedBusiness();
      const acme = await addCustomer(b, "Acme Co", "ap@acme.test");
      const invA = await addInvoice(b, acme, {
        number: "INV-A",
        balanceCents: 1_000,
        dueDate: IN_TEN_DAYS,
      });
      const invB = await addInvoice(b, acme, {
        number: "INV-B",
        balanceCents: 1_000,
        dueDate: IN_TEN_DAYS,
      });
      // Day 1: a tagged reply on B. Day 2: one untagged reply recorded on A and B.
      const runB1 = await addRun(b, invB);
      const olderOnB = await addMessage(b, {
        runId: runB1,
        invoiceId: invB,
        customerId: acme,
        stepId: b.emailStepId,
        to: "ap@acme.test",
        repliedAt: daysAgo(2),
        replyBody: "Who is this?",
      });
      for (const inv of [invA, invB]) {
        const run = await addRun(b, inv);
        await addMessage(b, {
          runId: run,
          invoiceId: inv,
          customerId: acme,
          stepId: b.emailStepId,
          to: "ap@acme.test",
          repliedAt: daysAgo(1),
          replyBody: "Paying both Friday",
        });
      }

      const shown = (await repo.list(b.businessId, NOW, 10)).items;
      expect(shown.map((i) => i.type)).toEqual(["reply"]);
      await handle(b.businessId, shown[0].id);

      expect((await repo.list(b.businessId, NOW, 10)).items).toEqual([]);
      expect(
        (await prisma.message.findUniqueOrThrow({ where: { id: olderOnB } }))
          .handledAt,
      ).not.toBeNull();
    });

    it("leaves a message's last-edited time alone (the bounced-address rule reads it)", async () => {
      const { b, newReply, alert } = await seedHandled();
      const before = await prisma.message.findMany({
        where: { id: { in: [newReply, alert] } },
        select: { id: true, updatedAt: true },
      });
      await handle(b.businessId, newReply);
      await handle(b.businessId, alert);
      const after = await prisma.message.findMany({
        where: { id: { in: [newReply, alert] } },
        select: { id: true, updatedAt: true },
      });
      expect(after).toEqual(expect.arrayContaining(before));
    });

    it("refuses another business's message, a plain message and an unknown id", async () => {
      const mine = await seedHandled();
      const theirs = await seedHandled();
      expect(await handle(mine.b.businessId, theirs.newReply)).toBe(
        "not_found",
      );
      expect(await handle(mine.b.businessId, mine.plain)).toBe("not_found");
      expect(await handle(mine.b.businessId, randomUUID())).toBe("not_found");
      expect(
        (
          await prisma.message.findUniqueOrThrow({
            where: { id: theirs.newReply },
          })
        ).handledAt,
      ).toBeNull();
    });
  });
});
