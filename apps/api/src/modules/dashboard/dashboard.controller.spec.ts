import { Test } from "@nestjs/testing";
import { GlobalExceptionFilter } from "../../common/filters/global-exception.filter";
import type { INestApplication } from "@nestjs/common";
import request from "supertest";
import { DashboardController } from "./dashboard.controller";
import { GetDashboardSummaryUseCase } from "./application/get-dashboard-summary.use-case";
import { GetNeedsAttentionUseCase } from "./application/get-needs-attention.use-case";
import { GetRecentWinsUseCase } from "./application/get-recent-wins.use-case";
import { GetComingUpUseCase } from "./application/get-coming-up.use-case";
import { GetNeedsYouUseCase } from "./application/get-needs-you.use-case";
import { MarkNeedsYouHandledUseCase } from "./application/mark-needs-you-handled.use-case";
import { NeedsYouMessageNotFoundError, NeedsYouRowChangedError } from "./domain/needs-you.errors";
import { BusinessAuthorizationService } from "../../common/auth-context/business-authorization.service";
import { CallerNotProvisionedError } from "../../common/auth-context/business-authorization.errors";
import { BusinessNotFoundError } from "../business/domain/business.errors";

const BIZ_ID = "11111111-1111-1111-1111-111111111111";
const USER_ID = "user_AAA";

const SAMPLE_SUMMARY = {
  outstanding: { totalCents: 250_000, count: 5 },
  recoveredThisMonth: { totalCents: 120_000, pctChangeVsLastMonth: 18.2 },
  avgDaysToPay: { currentDays: 12, previousDays: 15 },
  activeSequences: { count: 7 },
  aging: {
    current: { totalCents: 50_000, count: 2 },
    days1to30: { totalCents: 80_000, count: 2 },
    days31to60: { totalCents: 70_000, count: 1 },
    days61to90: { totalCents: 30_000, count: 0 },
    days90plus: { totalCents: 20_000, count: 0 },
  },
};

describe("DashboardController", () => {
  let app: INestApplication;
  let summaryUseCase: { execute: jest.Mock };
  let needsAttentionUseCase: jest.Mocked<GetNeedsAttentionUseCase>;
  let recentWinsUseCase: jest.Mocked<GetRecentWinsUseCase>;
  let comingUpUseCase: { execute: jest.Mock };
  let needsYouUseCase: { execute: jest.Mock };
  let markHandledUseCase: { execute: jest.Mock };
  let businessAuth: { assertCallerOwnsBusiness: jest.Mock };

  beforeEach(async () => {
    summaryUseCase = { execute: jest.fn() };
    needsAttentionUseCase = { execute: jest.fn() } as never;
    recentWinsUseCase = { execute: jest.fn() } as never;
    comingUpUseCase = { execute: jest.fn() };
    needsYouUseCase = { execute: jest.fn() };
    markHandledUseCase = { execute: jest.fn().mockResolvedValue(undefined) };
    businessAuth = {
      assertCallerOwnsBusiness: jest.fn().mockResolvedValue(undefined),
    };

    const module = await Test.createTestingModule({
      controllers: [DashboardController],
      providers: [
        { provide: GetDashboardSummaryUseCase, useValue: summaryUseCase },
        { provide: GetNeedsAttentionUseCase, useValue: needsAttentionUseCase },
        { provide: GetRecentWinsUseCase, useValue: recentWinsUseCase },
        { provide: GetComingUpUseCase, useValue: comingUpUseCase },
        { provide: GetNeedsYouUseCase, useValue: needsYouUseCase },
        { provide: MarkNeedsYouHandledUseCase, useValue: markHandledUseCase },
        { provide: BusinessAuthorizationService, useValue: businessAuth },
      ],
    }).compile();

    app = module.createNestApplication();

    app.useGlobalFilters(new GlobalExceptionFilter());
    // Stub Clerk auth — @AccountId() reads req.auth().userId
    app.use(
      (req: { auth: () => { userId: string } }, _res: unknown, next: () => void) => {
        req.auth = () => ({ userId: USER_ID });
        next();
      },
    );
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  describe("GET /v1/dashboard/summary", () => {
    it("returns 200 with summary envelope", async () => {
      summaryUseCase.execute.mockResolvedValue(SAMPLE_SUMMARY);

      const res = await request(app.getHttpServer())
        .get("/v1/dashboard/summary")
        .query({ businessId: BIZ_ID });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ data: SAMPLE_SUMMARY });
      expect(businessAuth.assertCallerOwnsBusiness).toHaveBeenCalledWith(USER_ID, BIZ_ID);
      expect(summaryUseCase.execute).toHaveBeenCalledWith(BIZ_ID);
    });

    it("returns 400 when businessId is missing", async () => {
      const res = await request(app.getHttpServer()).get("/v1/dashboard/summary");
      expect(res.status).toBe(400);
      expect(summaryUseCase.execute).not.toHaveBeenCalled();
    });

    it("returns 400 when businessId is not a UUID", async () => {
      const res = await request(app.getHttpServer())
        .get("/v1/dashboard/summary")
        .query({ businessId: "not-a-uuid" });
      expect(res.status).toBe(400);
      expect(summaryUseCase.execute).not.toHaveBeenCalled();
    });

    it("returns 401 when caller is not provisioned for the business", async () => {
      businessAuth.assertCallerOwnsBusiness.mockRejectedValueOnce(
        new CallerNotProvisionedError(USER_ID),
      );

      const res = await request(app.getHttpServer())
        .get("/v1/dashboard/summary")
        .query({ businessId: BIZ_ID });

      expect(res.status).toBe(401);
      expect(summaryUseCase.execute).not.toHaveBeenCalled();
    });

    it("returns 404 when the business does not exist (auth check)", async () => {
      businessAuth.assertCallerOwnsBusiness.mockRejectedValueOnce(
        new BusinessNotFoundError(BIZ_ID),
      );

      const res = await request(app.getHttpServer())
        .get("/v1/dashboard/summary")
        .query({ businessId: BIZ_ID });

      expect(res.status).toBe(404);
      expect(summaryUseCase.execute).not.toHaveBeenCalled();
    });

    it("returns 404 when the use case throws BusinessNotFoundError", async () => {
      summaryUseCase.execute.mockRejectedValueOnce(new BusinessNotFoundError(BIZ_ID));

      const res = await request(app.getHttpServer())
        .get("/v1/dashboard/summary")
        .query({ businessId: BIZ_ID });

      expect(res.status).toBe(404);
    });
  });

  describe("GET /v1/dashboard/needs-attention", () => {
    const SAMPLE_ITEMS = [
      {
        id: "msg-1",
        type: "client_replied" as const,
        invoiceId: "inv-1",
        invoiceNumber: "INV-001",
        customerId: "cust-1",
        customerName: "Acme",
        amountCents: 50_000,
        balanceDueCents: 25_000,
        daysOverdue: 14,
        occurredAt: "2026-05-20T10:00:00.000Z",
        summary: "Replied to a sequence message",
      },
    ];

    it("returns 200 with the items envelope (default limit 10)", async () => {
      needsAttentionUseCase.execute.mockResolvedValue(SAMPLE_ITEMS);

      const res = await request(app.getHttpServer())
        .get("/v1/dashboard/needs-attention")
        .query({ businessId: BIZ_ID });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ data: SAMPLE_ITEMS });
      expect(needsAttentionUseCase.execute).toHaveBeenCalledWith(BIZ_ID, 10);
    });

    it("forwards an explicit limit to the use case", async () => {
      needsAttentionUseCase.execute.mockResolvedValue([]);

      await request(app.getHttpServer())
        .get("/v1/dashboard/needs-attention")
        .query({ businessId: BIZ_ID, limit: 25 });

      expect(needsAttentionUseCase.execute).toHaveBeenCalledWith(BIZ_ID, 25);
    });

    it("returns 400 when limit > 50", async () => {
      const res = await request(app.getHttpServer())
        .get("/v1/dashboard/needs-attention")
        .query({ businessId: BIZ_ID, limit: 51 });
      expect(res.status).toBe(400);
      expect(needsAttentionUseCase.execute).not.toHaveBeenCalled();
    });

    it("returns 401 when caller does not own the business", async () => {
      businessAuth.assertCallerOwnsBusiness.mockRejectedValueOnce(
        new CallerNotProvisionedError(USER_ID),
      );
      const res = await request(app.getHttpServer())
        .get("/v1/dashboard/needs-attention")
        .query({ businessId: BIZ_ID });
      expect(res.status).toBe(401);
      expect(needsAttentionUseCase.execute).not.toHaveBeenCalled();
    });

    it("returns { data: [] } when nothing needs attention", async () => {
      needsAttentionUseCase.execute.mockResolvedValue([]);
      const res = await request(app.getHttpServer())
        .get("/v1/dashboard/needs-attention")
        .query({ businessId: BIZ_ID });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ data: [] });
    });
  });

  describe("GET /v1/dashboard/recent-wins", () => {
    const SAMPLE_WINS = [
      {
        id: "inv-1",
        invoiceId: "inv-1",
        invoiceNumber: "INV-001",
        customerId: "cust-1",
        customerName: "Acme Corp",
        amountCents: 420_000,
        paidAt: "2026-06-20T10:00:00.000Z",
      },
    ];

    it("returns 200 with the wins envelope (default limit 5)", async () => {
      recentWinsUseCase.execute.mockResolvedValue(SAMPLE_WINS);

      const res = await request(app.getHttpServer())
        .get("/v1/dashboard/recent-wins")
        .query({ businessId: BIZ_ID });

      expect(res.status).toBe(200);
      expect(res.body).toEqual({ data: SAMPLE_WINS });
      expect(recentWinsUseCase.execute).toHaveBeenCalledWith(BIZ_ID, 5);
    });

    it("forwards an explicit limit to the use case", async () => {
      recentWinsUseCase.execute.mockResolvedValue([]);

      await request(app.getHttpServer())
        .get("/v1/dashboard/recent-wins")
        .query({ businessId: BIZ_ID, limit: 20 });

      expect(recentWinsUseCase.execute).toHaveBeenCalledWith(BIZ_ID, 20);
    });

    it("returns 400 when limit > 50", async () => {
      const res = await request(app.getHttpServer())
        .get("/v1/dashboard/recent-wins")
        .query({ businessId: BIZ_ID, limit: 51 });
      expect(res.status).toBe(400);
      expect(recentWinsUseCase.execute).not.toHaveBeenCalled();
    });

    it("returns 401 when caller does not own the business", async () => {
      businessAuth.assertCallerOwnsBusiness.mockRejectedValueOnce(
        new CallerNotProvisionedError(USER_ID),
      );
      const res = await request(app.getHttpServer())
        .get("/v1/dashboard/recent-wins")
        .query({ businessId: BIZ_ID });
      expect(res.status).toBe(401);
      expect(recentWinsUseCase.execute).not.toHaveBeenCalled();
    });

    it("returns { data: [] } when there are no recent wins", async () => {
      recentWinsUseCase.execute.mockResolvedValue([]);
      const res = await request(app.getHttpServer())
        .get("/v1/dashboard/recent-wins")
        .query({ businessId: BIZ_ID });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ data: [] });
    });
  });

  describe("GET /v1/dashboard/needs-you", () => {
    const SAMPLE = {
      items: [{ type: "overdue", id: "overdue", count: 3, totalCents: 932_000, oldestDaysOverdue: 21 }],
      total: 1,
      isNewAccount: false,
    };

    it("returns 200 with the rows, total and day-one flag (default limit 20)", async () => {
      needsYouUseCase.execute.mockResolvedValue(SAMPLE);
      const res = await request(app.getHttpServer()).get("/v1/dashboard/needs-you").query({ businessId: BIZ_ID });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ data: SAMPLE });
      expect(businessAuth.assertCallerOwnsBusiness).toHaveBeenCalledWith(USER_ID, BIZ_ID);
      expect(needsYouUseCase.execute).toHaveBeenCalledWith(BIZ_ID, 20);
    });

    it("returns 400 when limit > 50", async () => {
      const res = await request(app.getHttpServer()).get("/v1/dashboard/needs-you").query({ businessId: BIZ_ID, limit: 51 });
      expect(res.status).toBe(400);
      expect(needsYouUseCase.execute).not.toHaveBeenCalled();
    });

    it("returns 404 when the business belongs to another account", async () => {
      businessAuth.assertCallerOwnsBusiness.mockRejectedValueOnce(new BusinessNotFoundError(BIZ_ID));
      const res = await request(app.getHttpServer()).get("/v1/dashboard/needs-you").query({ businessId: BIZ_ID });
      expect(res.status).toBe(404);
      expect(needsYouUseCase.execute).not.toHaveBeenCalled();
    });
  });

  describe("POST /v1/dashboard/needs-you/:messageId/handled", () => {
    const MSG_ID = "22222222-2222-2222-2222-222222222222";
    const SEEN = { seenAt: "2026-12-15T09:30:00.123Z" };

    it("returns 200 and marks the reply or call handled", async () => {
      const res = await request(app.getHttpServer())
        .post(`/v1/dashboard/needs-you/${MSG_ID}/handled`)
        .query({ businessId: BIZ_ID })
        .send(SEEN);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ data: { handled: true } });
      expect(businessAuth.assertCallerOwnsBusiness).toHaveBeenCalledWith(USER_ID, BIZ_ID);
      expect(markHandledUseCase.execute).toHaveBeenCalledWith(BIZ_ID, MSG_ID, new Date(SEEN.seenAt));
    });

    it("returns 400 without the time of the row the owner saw", async () => {
      const res = await request(app.getHttpServer())
        .post(`/v1/dashboard/needs-you/${MSG_ID}/handled`)
        .query({ businessId: BIZ_ID })
        .send({});
      expect(res.status).toBe(400);
      expect(markHandledUseCase.execute).not.toHaveBeenCalled();
    });

    it("returns 400 when the message id is not a UUID", async () => {
      const res = await request(app.getHttpServer()).post("/v1/dashboard/needs-you/nope/handled").query({ businessId: BIZ_ID }).send(SEEN);
      expect(res.status).toBe(400);
      expect(markHandledUseCase.execute).not.toHaveBeenCalled();
    });

    it("returns 404 when the business belongs to another account", async () => {
      businessAuth.assertCallerOwnsBusiness.mockRejectedValueOnce(new BusinessNotFoundError(BIZ_ID));
      const res = await request(app.getHttpServer())
        .post(`/v1/dashboard/needs-you/${MSG_ID}/handled`)
        .query({ businessId: BIZ_ID })
        .send(SEEN);
      expect(res.status).toBe(404);
      expect(markHandledUseCase.execute).not.toHaveBeenCalled();
    });

    it("accepts the time with a time-zone offset", async () => {
      const res = await request(app.getHttpServer())
        .post(`/v1/dashboard/needs-you/${MSG_ID}/handled`)
        .query({ businessId: BIZ_ID })
        .send({ seenAt: "2026-12-15T11:30:00.123+02:00" });
      expect(res.status).toBe(200);
      expect(markHandledUseCase.execute).toHaveBeenCalledWith(BIZ_ID, MSG_ID, new Date(SEEN.seenAt));
    });

    it("returns 409 when something newer came in after Home showed the row", async () => {
      markHandledUseCase.execute.mockRejectedValueOnce(new NeedsYouRowChangedError(MSG_ID));
      const res = await request(app.getHttpServer())
        .post(`/v1/dashboard/needs-you/${MSG_ID}/handled`)
        .query({ businessId: BIZ_ID })
        .send(SEEN);
      expect(res.status).toBe(409);
    });

    it("returns 404 when the business has no such reply or call", async () => {
      markHandledUseCase.execute.mockRejectedValueOnce(new NeedsYouMessageNotFoundError(MSG_ID));
      const res = await request(app.getHttpServer())
        .post(`/v1/dashboard/needs-you/${MSG_ID}/handled`)
        .query({ businessId: BIZ_ID })
        .send(SEEN);
      expect(res.status).toBe(404);
    });
  });

  describe("GET /v1/dashboard/coming-up", () => {
    const SAMPLE = {
      timezone: "America/New_York",
      items: [
        {
          runId: "run-1",
          invoiceId: "inv-1",
          invoiceNumber: "INV-1037",
          customerName: "Delta LLC",
          emailName: "Second reminder",
          isOwnerAlert: false,
          sendAt: "2026-12-17T14:00:00.000Z",
        },
      ],
    };

    it("returns 200 with the coming-up emails (default limit 10)", async () => {
      comingUpUseCase.execute.mockResolvedValue(SAMPLE);
      const res = await request(app.getHttpServer())
        .get("/v1/dashboard/coming-up")
        .query({ businessId: BIZ_ID });
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ data: SAMPLE });
      expect(comingUpUseCase.execute).toHaveBeenCalledWith(BIZ_ID, 10);
    });

    it("returns 400 when limit > 50", async () => {
      const res = await request(app.getHttpServer())
        .get("/v1/dashboard/coming-up")
        .query({ businessId: BIZ_ID, limit: 51 });
      expect(res.status).toBe(400);
      expect(comingUpUseCase.execute).not.toHaveBeenCalled();
    });

    it("returns 404 when the business belongs to another account", async () => {
      businessAuth.assertCallerOwnsBusiness.mockRejectedValueOnce(
        new BusinessNotFoundError(BIZ_ID),
      );
      const res = await request(app.getHttpServer())
        .get("/v1/dashboard/coming-up")
        .query({ businessId: BIZ_ID });
      expect(res.status).toBe(404);
      expect(comingUpUseCase.execute).not.toHaveBeenCalled();
    });
  });
});
