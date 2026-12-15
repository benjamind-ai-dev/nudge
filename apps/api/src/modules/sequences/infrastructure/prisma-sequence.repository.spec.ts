import { Test } from "@nestjs/testing";
import { PrismaClient, createDefaultTiersAndSequences } from "@nudge/database";
import { randomUUID } from "crypto";
import { PRISMA_CLIENT } from "../../../common/database/database.module";
import { SequenceNotFoundError } from "../domain/sequence.errors";
import { PrismaSequenceRepository } from "./prisma-sequence.repository";

describe("PrismaSequenceRepository default follow-up (integration)", () => {
  let prisma: PrismaClient;
  let repo: PrismaSequenceRepository;
  const accountIds: string[] = [];

  beforeAll(async () => {
    prisma = new PrismaClient();
    await prisma.$connect();
    const moduleRef = await Test.createTestingModule({
      providers: [PrismaSequenceRepository, { provide: PRISMA_CLIENT, useValue: prisma }],
    }).compile();
    repo = moduleRef.get(PrismaSequenceRepository);
  });

  afterEach(async () => {
    for (const accountId of accountIds.splice(0)) {
      await prisma.sequenceStep.deleteMany({ where: { sequence: { business: { accountId } } } });
      await prisma.customer.deleteMany({ where: { business: { accountId } } });
      await prisma.relationshipTier.deleteMany({ where: { business: { accountId } } });
      await prisma.sequence.deleteMany({ where: { business: { accountId } } });
      await prisma.business.deleteMany({ where: { accountId } });
      await prisma.account.deleteMany({ where: { id: accountId } });
    }
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function mkBusiness(): Promise<string> {
    const account = await prisma.account.create({
      data: {
        name: "Test",
        email: `t-${randomUUID()}@example.com`,
        plan: "starter",
        status: "active",
        maxBusinesses: 1,
      },
    });
    accountIds.push(account.id);
    const business = await prisma.business.create({
      data: {
        accountId: account.id,
        name: "Biz",
        accountingProvider: "quickbooks",
        senderName: "Sender",
        senderEmail: "s@example.com",
        timezone: "UTC",
      },
    });
    return business.id;
  }

  async function mkSequence(businessId: string, isDefault: boolean): Promise<string> {
    const seq = await prisma.sequence.create({
      data: { businessId, name: `Seq ${randomUUID()}`, isDefault },
    });
    return seq.id;
  }

  async function defaultIds(businessId: string): Promise<string[]> {
    const rows = await prisma.sequence.findMany({
      where: { businessId, isDefault: true },
      select: { id: true },
    });
    return rows.map((r) => r.id);
  }

  it("setDefault moves the default: the previous default is unset in the same call", async () => {
    const businessId = await mkBusiness();
    const oldDefault = await mkSequence(businessId, true);
    const next = await mkSequence(businessId, false);

    const result = await repo.setDefault(next, businessId);

    expect(result.id).toBe(next);
    expect(result.isDefault).toBe(true);
    expect(await defaultIds(businessId)).toEqual([next]);
    expect(oldDefault).not.toBe(next);
  });

  it("setDefault is idempotent for the current default", async () => {
    const businessId = await mkBusiness();
    const current = await mkSequence(businessId, true);

    await repo.setDefault(current, businessId);

    expect(await defaultIds(businessId)).toEqual([current]);
  });

  it("setDefault throws SequenceNotFoundError for another business's sequence and changes nothing", async () => {
    const mine = await mkBusiness();
    const theirs = await mkBusiness();
    const myDefault = await mkSequence(mine, true);
    const theirDefault = await mkSequence(theirs, true);
    const theirOther = await mkSequence(theirs, false);

    await expect(repo.setDefault(theirOther, mine)).rejects.toBeInstanceOf(SequenceNotFoundError);

    expect(await defaultIds(mine)).toEqual([myDefault]);
    expect(await defaultIds(theirs)).toEqual([theirDefault]);
  });

  it("the database refuses a second default for the same business", async () => {
    const businessId = await mkBusiness();
    await mkSequence(businessId, true);

    await expect(mkSequence(businessId, true)).rejects.toThrow();
  });

  it("findAllByBusiness exposes isDefault and the customer-override count", async () => {
    const businessId = await mkBusiness();
    const defaultId = await mkSequence(businessId, true);
    const other = await mkSequence(businessId, false);
    for (let i = 0; i < 2; i++) {
      await prisma.customer.create({
        data: {
          businessId,
          externalId: `c-${randomUUID()}`,
          provider: "quickbooks",
          companyName: `Acme ${i}`,
          sequenceId: other,
        },
      });
    }

    const list = await repo.findAllByBusiness(businessId);

    const byId = new Map(list.map((s) => [s.id, s]));
    expect(byId.get(defaultId)).toMatchObject({ isDefault: true, customerCount: 0 });
    expect(byId.get(other)).toMatchObject({ isDefault: false, customerCount: 2 });
  });

  it("a new business seeded with createDefaultTiersAndSequences ends up with exactly one default", async () => {
    const businessId = await mkBusiness();

    await createDefaultTiersAndSequences(prisma, businessId);

    const all = await prisma.sequence.findMany({ where: { businessId } });
    expect(all.length).toBeGreaterThan(1);
    expect(all.filter((s) => s.isDefault)).toHaveLength(1);
  });
});
