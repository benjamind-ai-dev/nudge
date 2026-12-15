import { Test } from "@nestjs/testing";
import { PrismaClient, createDefaultTiersAndSequences } from "@nudge/database";
import { randomUUID } from "crypto";
import { PRISMA_CLIENT } from "../../../common/database/database.module";
import {
  CannotDefaultEmptySequenceError,
  CannotDefaultPausedSequenceError,
  DefaultSequenceCannotBeDeletedError,
  SequenceInUseError,
  SequenceNotFoundError,
} from "../domain/sequence.errors";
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

  // Steps are created by default so a sequence can be made the default.
  async function mkSequence(
    businessId: string,
    isDefault: boolean,
    opts: { isActive?: boolean; withStep?: boolean } = {},
  ): Promise<string> {
    const seq = await prisma.sequence.create({
      data: {
        businessId,
        name: `Seq ${randomUUID()}`,
        isDefault,
        isActive: opts.isActive ?? true,
        ...(opts.withStep !== false && {
          steps: { create: { stepOrder: 1, delayDays: 0, channel: "email", bodyTemplate: "Body" } },
        }),
      },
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

  it("two concurrent setDefault calls serialize: both succeed and exactly one default remains", async () => {
    const businessId = await mkBusiness();
    await mkSequence(businessId, true);
    const a = await mkSequence(businessId, false);
    const b = await mkSequence(businessId, false);

    const results = await Promise.allSettled([repo.setDefault(a, businessId), repo.setDefault(b, businessId)]);

    expect(results.map((r) => r.status)).toEqual(["fulfilled", "fulfilled"]);
    const defaults = await defaultIds(businessId);
    expect(defaults).toHaveLength(1);
    expect([a, b]).toContain(defaults[0]);
  });

  it("two concurrent first creates: one becomes the default, the other is created as a normal follow-up", async () => {
    const businessId = await mkBusiness();

    const [x, y] = await Promise.all([
      repo.create({ businessId, name: "First A", isDefault: true }),
      repo.create({ businessId, name: "First B", isDefault: true }),
    ]);

    expect([x.isDefault, y.isDefault].sort()).toEqual([false, true]);
    expect(await defaultIds(businessId)).toHaveLength(1);
  });

  it("customerCount counts only active customers", async () => {
    const businessId = await mkBusiness();
    const seq = await mkSequence(businessId, true);
    for (const isActive of [true, true, false]) {
      await prisma.customer.create({
        data: {
          businessId,
          externalId: `c-${randomUUID()}`,
          provider: "quickbooks",
          companyName: "Acme",
          sequenceId: seq,
          isActive,
        },
      });
    }

    const [row] = await repo.findAllByBusiness(businessId);

    expect(row.customerCount).toBe(2);
    expect(row.inUse).toBe(true);
  });

  it("setDefault re-checks paused / empty inside the transaction and changes nothing", async () => {
    const businessId = await mkBusiness();
    const current = await mkSequence(businessId, true);
    const paused = await mkSequence(businessId, false, { isActive: false });
    const empty = await mkSequence(businessId, false, { withStep: false });

    await expect(repo.setDefault(paused, businessId)).rejects.toBeInstanceOf(CannotDefaultPausedSequenceError);
    await expect(repo.setDefault(empty, businessId)).rejects.toBeInstanceOf(CannotDefaultEmptySequenceError);

    expect(await defaultIds(businessId)).toEqual([current]);
  });

  it("delete refuses the default (even if the use case's earlier check was stale) and removes others", async () => {
    const businessId = await mkBusiness();
    const def = await mkSequence(businessId, true);
    const other = await mkSequence(businessId, false);

    await expect(repo.delete(def, businessId)).rejects.toBeInstanceOf(DefaultSequenceCannotBeDeletedError);
    await repo.delete(other, businessId);

    expect(await prisma.sequence.count({ where: { businessId } })).toBe(1);
    expect(await defaultIds(businessId)).toEqual([def]);
  });

  it("delete of an unknown id keeps the old SequenceNotFoundError behaviour", async () => {
    const businessId = await mkBusiness();

    await expect(repo.delete(randomUUID(), businessId)).rejects.toBeInstanceOf(SequenceNotFoundError);
  });

  it("the default follow-up's summary keeps the normal inUseReason (no 'default' reason)", async () => {
    const businessId = await mkBusiness();
    const def = await mkSequence(businessId, true);

    const [row] = await repo.findAllByBusiness(businessId);

    expect(row).toMatchObject({ id: def, isDefault: true, inUse: false, inUseReason: null });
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

describe("PrismaSequenceRepository.delete when the default moves mid-delete (stubbed client)", () => {
  const mkRepo = (deleteCounts: number[]) => {
    const deleteMany = jest.fn();
    for (const count of deleteCounts) deleteMany.mockResolvedValueOnce({ count });
    const findFirst = jest
      .fn()
      .mockResolvedValueOnce({ id: "seq-1" }) // existence check
      .mockResolvedValueOnce({ isDefault: false }); // re-read after a 0-row delete
    const stub = { sequence: { findFirst, deleteMany } } as unknown as PrismaClient;
    return { repo: new PrismaSequenceRepository(stub), deleteMany };
  };

  it("retries once when the row is no longer the default and then deletes it", async () => {
    const { repo, deleteMany } = mkRepo([0, 1]);

    await expect(repo.delete("seq-1", "biz-1")).resolves.toBeUndefined();
    expect(deleteMany).toHaveBeenCalledTimes(2);
  });

  it("throws SequenceInUseError instead of returning normally when the retry also deletes nothing", async () => {
    const { repo, deleteMany } = mkRepo([0, 0]);

    await expect(repo.delete("seq-1", "biz-1")).rejects.toBeInstanceOf(SequenceInUseError);
    expect(deleteMany).toHaveBeenCalledTimes(2);
  });
});
