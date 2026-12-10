import { Test } from "@nestjs/testing";
import { ConfigService } from "@nestjs/config";
import { PrismaClient } from "@nudge/database";
import { randomUUID } from "crypto";
import { PRISMA_CLIENT } from "../../../common/database/database.module";
import { PrismaSyncConnectionReader } from "./prisma-sync-connection.reader";

describe("PrismaSyncConnectionReader (integration)", () => {
  let prisma: PrismaClient;
  let reader: PrismaSyncConnectionReader;
  let accountId: string;
  let businessId: string;

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
    const module = await Test.createTestingModule({
      providers: [
        PrismaSyncConnectionReader,
        { provide: PRISMA_CLIENT, useValue: prisma },
        { provide: ConfigService, useValue: { get: () => "unused-in-these-tests" } },
      ],
    }).compile();
    reader = module.get(PrismaSyncConnectionReader);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    const account = await prisma.account.create({
      data: {
        name: "Test",
        email: `t-${randomUUID()}@example.com`,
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
        senderName: "Sender",
        senderEmail: "s@example.com",
        timezone: "Europe/London",
      },
    });
    businessId = business.id;
  });

  afterEach(async () => {
    await prisma.connection.deleteMany({ where: { businessId } });
    await prisma.business.deleteMany({ where: { id: businessId } });
    await prisma.account.deleteMany({ where: { id: accountId } });
  });

  async function addConnection(lastSyncedAt: Date | null): Promise<string> {
    const row = await prisma.connection.create({
      data: {
        businessId,
        provider: "quickbooks",
        status: "connected",
        accessToken: "x",
        refreshToken: "y",
        tokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
        realmId: `realm-${randomUUID()}`,
        lastSyncedAt,
      },
      select: { id: true },
    });
    return row.id;
  }

  describe("markSynced (LR-07)", () => {
    const syncedAt = new Date("2026-12-10T12:00:00Z");

    it("reports the first sync since connect and returns the business timezone", async () => {
      const id = await addConnection(null);

      const result = await reader.markSynced(businessId, id, syncedAt);

      expect(result).toEqual({ firstSyncSinceConnect: true, businessTimezone: "Europe/London" });
      const row = await prisma.connection.findFirstOrThrow({ where: { id } });
      expect(row.lastSyncedAt?.toISOString()).toBe(syncedAt.toISOString());
    });

    it("reports a later sync when the connection was already synced", async () => {
      const id = await addConnection(new Date("2026-12-09T12:00:00Z"));

      const result = await reader.markSynced(businessId, id, syncedAt);

      expect(result.firstSyncSinceConnect).toBe(false);
      const row = await prisma.connection.findFirstOrThrow({ where: { id } });
      expect(row.lastSyncedAt?.toISOString()).toBe(syncedAt.toISOString());
    });

    it("refuses a connection id that belongs to another business", async () => {
      const id = await addConnection(null);

      await expect(reader.markSynced(randomUUID(), id, syncedAt)).rejects.toThrow();

      const row = await prisma.connection.findFirstOrThrow({ where: { id } });
      expect(row.lastSyncedAt).toBeNull();
    });
  });
});
