import { GetInvoiceBucketsUseCase } from "./get-invoice-buckets.use-case";
import type { InvoiceBucketTotals } from "@nudge/shared";
import type { InvoiceRepository } from "../domain/invoice.repository";

const totals: InvoiceBucketTotals = {
  notDue: { totalCents: 1_000, count: 1 },
  followingUp: { totalCents: 2_000, count: 2 },
  notFollowedUp: { totalCents: 3_000, count: 3, oldestDaysOverdue: 12 },
  paid: { totalCents: 4_000, count: 4 },
};

describe("GetInvoiceBucketsUseCase", () => {
  it("returns the business's bucket totals as of now", async () => {
    const repo = {
      getBucketTotals: jest.fn().mockResolvedValue(totals),
    } as unknown as InvoiceRepository;
    const before = Date.now();

    const result = await new GetInvoiceBucketsUseCase(repo).execute("biz-1");

    expect(result).toEqual(totals);
    const [businessId, now] = (repo.getBucketTotals as jest.Mock).mock.calls[0];
    expect(businessId).toBe("biz-1");
    expect((now as Date).getTime()).toBeGreaterThanOrEqual(before);
    expect((now as Date).getTime()).toBeLessThanOrEqual(Date.now());
  });
});
