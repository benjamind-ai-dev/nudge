import { Test } from "@nestjs/testing";
import { PrismaClient } from "@nudge/database";
import { PRISMA_CLIENT } from "../../../common/database/database.module";
import {
  createTenantFixture,
  type TenantFixture,
} from "../../../common/testing/tenant-fixture";
import { PrismaResendEventsSequenceRunRepository } from "./resend-events-sequence-run.repository";

describe("PrismaResendEventsSequenceRunRepository.stopRun (integration)", () => {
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

  it("stops an active run and sets completedAt", async () => {
    const run = await fx.mkRun(await fx.mkInvoice(fx.customerId), "active");

    await repo.stopRun(run, fx.businessId, "client_replied");

    const after = await runOf(run);
    expect(after.status).toBe("stopped");
    expect(after.stoppedReason).toBe("client_replied");
    expect(after.completedAt).not.toBeNull();
  });

  it("leaves a completed run untouched", async () => {
    const run = await fx.mkRun(await fx.mkInvoice(fx.customerId), "completed");
    await repo.stopRun(run, fx.businessId, "client_replied");
    expect((await runOf(run)).status).toBe("completed");
  });

  it("does not stop a run when the business id is another tenant's", async () => {
    const run = await fx.mkRun(await fx.mkInvoice(fx.customerId), "active");
    const other = await createTenantFixture(prisma);
    try {
      await repo.stopRun(run, other.businessId, "client_replied");
      expect((await runOf(run)).status).toBe("active");
    } finally {
      await other.cleanup();
    }
  });
});
