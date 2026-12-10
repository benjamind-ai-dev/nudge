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

  describe("findSyncState / markSynced (LR-07)", () => {
    const syncedAt = new Date("2026-12-10T12:00:00Z");

    it("reports not synced since connect while lastSyncedAt is null, with the business timezone", async () => {
      const id = await addConnection(null);

      const state = await reader.findSyncState(businessId, id);

      expect(state).toEqual({ syncedSinceConnect: false, businessTimezone: "Europe/London" });
    });

    it("reports synced since connect once lastSyncedAt is set", async () => {
      const id = await addConnection(new Date("2026-12-09T12:00:00Z"));

      const state = await reader.findSyncState(businessId, id);

      expect(state.syncedSinceConnect).toBe(true);
    });

    it("markSynced sets lastSyncedAt", async () => {
      const id = await addConnection(null);

      await reader.markSynced(businessId, id, syncedAt);

      const row = await prisma.connection.findFirstOrThrow({ where: { id } });
      expect(row.lastSyncedAt?.toISOString()).toBe(syncedAt.toISOString());
    });

    it("refuses a connection id that belongs to another business", async () => {
      const id = await addConnection(null);

      await expect(reader.findSyncState(randomUUID(), id)).rejects.toThrow();
      await reader.markSynced(randomUUID(), id, syncedAt);

      const row = await prisma.connection.findFirstOrThrow({ where: { id } });
      expect(row.lastSyncedAt).toBeNull();
    });
  });
});
