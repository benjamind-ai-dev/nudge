import { PrismaClient } from "@nudge/database";
import { PrismaBusinessRepository } from "./prisma-business.repository";

describe("PrismaBusinessRepository (integration)", () => {
  let prisma: PrismaClient;
  let repo: PrismaBusinessRepository;
  let seededAccountIds: string[] = [];

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  beforeEach(() => {
    seededAccountIds = [];
    repo = new PrismaBusinessRepository(prisma);
  });

  afterEach(async () => {
    if (seededAccountIds.length === 0) return;
    // Cascades to the business and its connections. Scoped to this spec's rows.
    await prisma.account.deleteMany({ where: { id: { in: seededAccountIds } } });
  });

  async function seed(connectionLastSyncedAt: Date | null) {
    const account = await prisma.account.create({
      data: {
        name: "Test Account",
        email: `biz-repo-${Date.now()}-${Math.random()}@t.io`,
        plan: "starter",
        status: "active",
        maxBusinesses: 1,
      },
    });
    seededAccountIds.push(account.id);
    const business = await prisma.business.create({
      data: {
        accountId: account.id,
        name: "Acme",
        accountingProvider: "quickbooks",
        senderName: "S",
        senderEmail: "s@s.io",
        timezone: "UTC",
        // The legacy column is never written by the sync; it must not be what we report.
        lastSyncAt: null,
      },
    });
    await prisma.connection.create({
      data: {
        businessId: business.id,
        provider: "quickbooks",
        accessToken: "AT",
        refreshToken: "RT",
        tokenExpiresAt: new Date("2030-01-01T00:00:00Z"),
        status: "connected",
        lastSyncedAt: connectionLastSyncedAt,
      },
    });
    return { accountId: account.id, businessId: business.id };
  }

  it("reports the connection's last finished sync (connections.last_synced_at)", async () => {
    const syncedAt = new Date("2026-12-15T10:00:00Z");
    const { accountId, businessId } = await seed(syncedAt);

    const byId = await repo.findById(businessId);
    const byAccount = await repo.findByAccountId(accountId);

    expect(byId?.connections).toEqual([
      { provider: "quickbooks", status: "connected", lastSyncAt: syncedAt },
    ]);
    expect(byAccount[0].connections[0].lastSyncAt).toEqual(syncedAt);
  });

  it("reports null while the connection has never finished a sync", async () => {
    const { businessId } = await seed(null);

    const business = await repo.findById(businessId);

    expect(business?.connections[0].lastSyncAt).toBeNull();
  });
});
