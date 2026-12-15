import { SetDefaultSequenceUseCase } from "./set-default-sequence.use-case";
import type { SequenceRepository } from "../domain/sequence.repository";
import type { SequenceWithSteps } from "../domain/sequence.entity";
import {
  CannotDefaultEmptySequenceError,
  CannotDefaultPausedSequenceError,
  SequenceNotFoundError,
} from "../domain/sequence.errors";

const mkSeq = (over: Partial<SequenceWithSteps> = {}): SequenceWithSteps =>
  ({ id: "seq-1", isActive: true, isDefault: false, stepCount: 3, ...over }) as SequenceWithSteps;

const mkRepo = (found: SequenceWithSteps | null) =>
  ({
    findById: jest.fn().mockResolvedValue(found),
    setDefault: jest.fn().mockResolvedValue({ id: "seq-1", isDefault: true }),
  }) as unknown as SequenceRepository;

describe("SetDefaultSequenceUseCase", () => {
  it("sets an active follow-up with steps as the default", async () => {
    const repo = mkRepo(mkSeq());

    const result = await new SetDefaultSequenceUseCase(repo).execute("seq-1", "biz-1");

    expect(repo.findById).toHaveBeenCalledWith("seq-1", "biz-1");
    expect(repo.setDefault).toHaveBeenCalledWith("seq-1", "biz-1");
    expect(result).toMatchObject({ isDefault: true });
  });

  it("throws SequenceNotFoundError (404) for an unknown or other-tenant sequence", async () => {
    const repo = mkRepo(null);

    await expect(new SetDefaultSequenceUseCase(repo).execute("seq-1", "biz-1")).rejects.toThrow(SequenceNotFoundError);
    expect(repo.setDefault).not.toHaveBeenCalled();
  });

  it("refuses a paused follow-up with a plain 409", async () => {
    const repo = mkRepo(mkSeq({ isActive: false }));
    const useCase = new SetDefaultSequenceUseCase(repo);

    await expect(useCase.execute("seq-1", "biz-1")).rejects.toThrow(CannotDefaultPausedSequenceError);
    const err = new CannotDefaultPausedSequenceError("seq-1");
    expect(err.httpStatus).toBe(409);
    expect(err.message).toBe("This follow-up is paused. Turn it on before making it the default.");
    expect(repo.setDefault).not.toHaveBeenCalled();
  });

  it("refuses a follow-up with no steps with a plain 409", async () => {
    const repo = mkRepo(mkSeq({ stepCount: 0 }));

    await expect(new SetDefaultSequenceUseCase(repo).execute("seq-1", "biz-1")).rejects.toThrow(
      CannotDefaultEmptySequenceError,
    );
    expect(new CannotDefaultEmptySequenceError("seq-1").httpStatus).toBe(409);
    expect(repo.setDefault).not.toHaveBeenCalled();
  });
});
