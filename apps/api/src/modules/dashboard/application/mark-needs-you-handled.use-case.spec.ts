import { MarkNeedsYouHandledUseCase } from "./mark-needs-you-handled.use-case";
import { NeedsYouMessageNotFoundError } from "../domain/needs-you.errors";
import type { NeedsYouRepository } from "../domain/needs-you.repository";

function repoWith(found: boolean): NeedsYouRepository {
  return { list: jest.fn(), markHandled: jest.fn().mockResolvedValue(found) };
}

describe("MarkNeedsYouHandledUseCase", () => {
  it("marks the business's reply or call handled", async () => {
    const repo = repoWith(true);

    const seenAt = new Date("2026-12-16T10:00:00Z");
    await new MarkNeedsYouHandledUseCase(repo).execute(
      "biz-1",
      "msg-1",
      seenAt,
    );

    expect(repo.markHandled).toHaveBeenCalledWith("biz-1", "msg-1", seenAt);
  });

  it("fails with not found when the business has no such reply or call", async () => {
    await expect(
      new MarkNeedsYouHandledUseCase(repoWith(false)).execute(
        "biz-1",
        "msg-x",
        new Date(),
      ),
    ).rejects.toBeInstanceOf(NeedsYouMessageNotFoundError);
  });
});
