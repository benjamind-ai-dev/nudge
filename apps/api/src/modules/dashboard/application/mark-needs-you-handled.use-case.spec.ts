import { MarkNeedsYouHandledUseCase } from "./mark-needs-you-handled.use-case";
import { NeedsYouMessageNotFoundError } from "../domain/needs-you.errors";
import type { NeedsYouRepository } from "../domain/needs-you.repository";

function repoWith(found: boolean): NeedsYouRepository {
  return { list: jest.fn(), markHandled: jest.fn().mockResolvedValue(found) };
}

describe("MarkNeedsYouHandledUseCase", () => {
  it("marks the reply or call handled now", async () => {
    const repo = repoWith(true);
    const before = Date.now();

    await new MarkNeedsYouHandledUseCase(repo).execute("biz-1", "msg-1");

    const [businessId, messageId, now] = (repo.markHandled as jest.Mock).mock.calls[0];
    expect([businessId, messageId]).toEqual(["biz-1", "msg-1"]);
    expect((now as Date).getTime()).toBeGreaterThanOrEqual(before);
  });

  it("fails with not found when the business has no such reply or call", async () => {
    await expect(new MarkNeedsYouHandledUseCase(repoWith(false)).execute("biz-1", "msg-x")).rejects.toBeInstanceOf(
      NeedsYouMessageNotFoundError,
    );
  });
});
