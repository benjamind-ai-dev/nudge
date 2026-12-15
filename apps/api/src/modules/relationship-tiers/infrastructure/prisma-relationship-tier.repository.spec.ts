import { Test } from "@nestjs/testing";
import { PrismaClient } from "@nudge/database";
import { randomUUID } from "crypto";
import { PRISMA_CLIENT } from "../../../common/database/database.module";
import { PrismaRelationshipTierRepository } from "./prisma-relationship-tier.repository";

describe("PrismaRelationshipTierRepository keeps the default follow-up in step (integration)", () => {
  let prisma: PrismaClient;
  let repo: PrismaRelationshipTierRepository;
  let accountId: string;
  let businessId: string;

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
    const moduleRef = await Test.createTestingModule({
      providers: [PrismaRelationshipTierRepository, { provide: PRISMA_CLIENT, useValue: prisma }],
    }).compile();
    repo = moduleRef.get(PrismaRelationshipTierRepository);
  });

  beforeEach(async () => {
    const account = await prisma.account.create({
      data: { name: "T", email: `t-${randomUUID()}@example.com`, plan: "starter", status: "active", maxBusinesses: 1 },
    });
    accountId = account.id;
    const business = await prisma.business.create({
      data: {
        accountId,
        name: "Biz",
        accountingProvider: "quickbooks",
        senderName: "S",
        senderEmail: "s@example.com",
        timezone: "UTC",
      },
    });
    businessId = business.id;
  });

  afterEach(async () => {
    await prisma.relationshipTier.deleteMany({ where: { businessId } });
    await prisma.sequence.deleteMany({ where: { businessId } });
    await prisma.business.deleteMany({ where: { accountId } });
    await prisma.account.deleteMany({ where: { id: accountId } });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const mkSeq = async (isActive = true, isDefault = false) =>
    (await prisma.sequence.create({ data: { businessId, name: `S ${randomUUID()}`, isActive, isDefault } })).id;
  const mkTier = async (isDefault: boolean, sortOrder: number, sequenceId: string | null) =>
    (await prisma.relationshipTier.create({ data: { businessId, name: `T ${randomUUID()}`, isDefault, sortOrder, sequenceId } })).id;
  const defaults = async () =>
    (await prisma.sequence.findMany({ where: { businessId, isDefault: true }, select: { id: true } })).map((s) => s.id);

  it("repointing the default tier's follow-up moves the business default", async () => {
    const standard = await mkSeq(true, true);
    const other = await mkSeq();
    const tier = await mkTier(true, 1, standard);

    await repo.update(tier, businessId, { sequenceId: other });

    expect(await defaults()).toEqual([other]);
  });

  it("promoting another tier to default moves the default to that tier's follow-up", async () => {
    const standard = await mkSeq(true, true);
    const vip = await mkSeq();
    await mkTier(true, 1, standard);
    const vipTier = await mkTier(false, 2, vip);

    await repo.update(vipTier, businessId, { isDefault: true });

    expect(await defaults()).toEqual([vip]);
  });

  it("clears the default when the default tier ends up with no follow-up", async () => {
    const standard = await mkSeq(true, true);
    const tier = await mkTier(true, 1, standard);

    await repo.update(tier, businessId, { sequenceId: null });

    expect(await defaults()).toEqual([]);
  });

  it("leaves the default alone for a rename or for editing a non-default tier", async () => {
    const standard = await mkSeq(true, true);
    const vip = await mkSeq();
    const tier = await mkTier(true, 1, standard);
    const vipTier = await mkTier(false, 2, null);

    await repo.update(tier, businessId, { name: "Renamed" });
    await repo.update(vipTier, businessId, { sequenceId: vip });

    expect(await defaults()).toEqual([standard]);
  });
});
