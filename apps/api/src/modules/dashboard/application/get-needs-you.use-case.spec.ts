import { GetNeedsYouUseCase } from "./get-needs-you.use-case";
import type { NeedsYouRepository } from "../domain/needs-you.repository";

describe("GetNeedsYouUseCase", () => {
  it("asks for the business's rows as of now, up to the limit", async () => {
    const result = { items: [], total: 0, isNewAccount: true };
    const repo: NeedsYouRepository = { list: jest.fn().mockResolvedValue(result), markHandled: jest.fn() };
    const before = Date.now();

    await expect(new GetNeedsYouUseCase(repo).execute("biz-1", 20)).resolves.toBe(result);

    const [businessId, now, limit] = (repo.list as jest.Mock).mock.calls[0];
    expect(businessId).toBe("biz-1");
    expect(limit).toBe(20);
    expect((now as Date).getTime()).toBeGreaterThanOrEqual(before);
    expect((now as Date).getTime()).toBeLessThanOrEqual(Date.now());
  });
});
