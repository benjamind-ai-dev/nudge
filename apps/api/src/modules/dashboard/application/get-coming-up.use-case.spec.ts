import { GetComingUpUseCase, COMING_UP_WINDOW_DAYS } from "./get-coming-up.use-case";
import type { ComingUpRepository } from "../domain/coming-up.repository";

const DAY_MS = 24 * 60 * 60 * 1000;

describe("GetComingUpUseCase", () => {
  it("asks for the next 7 days of emails", async () => {
    const result = { timezone: "UTC", items: [] };
    const repo: ComingUpRepository = { list: jest.fn().mockResolvedValue(result) };
    const before = Date.now();

    await expect(new GetComingUpUseCase(repo).execute("biz-1", 10)).resolves.toBe(result);

    const [businessId, until, limit] = (repo.list as jest.Mock).mock.calls[0];
    expect(businessId).toBe("biz-1");
    expect(limit).toBe(10);
    expect(COMING_UP_WINDOW_DAYS).toBe(7);
    expect((until as Date).getTime()).toBeGreaterThanOrEqual(before + 7 * DAY_MS);
    expect((until as Date).getTime()).toBeLessThanOrEqual(Date.now() + 7 * DAY_MS);
  });
});
