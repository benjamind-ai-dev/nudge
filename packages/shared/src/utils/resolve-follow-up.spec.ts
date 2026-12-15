import { describe, expect, it } from "vitest";
import { resolveFollowUpSequenceId } from "./resolve-follow-up";

const active = (id: string) => ({ id, isActive: true });
const paused = (id: string) => ({ id, isActive: false });

describe("resolveFollowUpSequenceId", () => {
  it("prefers an active customer override over the default", () => {
    expect(resolveFollowUpSequenceId(active("override"), active("default"))).toBe("override");
  });

  it("uses the default when the customer has no override", () => {
    expect(resolveFollowUpSequenceId(null, active("default"))).toBe("default");
  });

  it("falls through to the default when the override is paused", () => {
    expect(resolveFollowUpSequenceId(paused("override"), active("default"))).toBe("default");
  });

  it("returns null when there is no override and no default", () => {
    expect(resolveFollowUpSequenceId(null, null)).toBeNull();
  });

  it("returns null when the default is paused and there is no usable override", () => {
    expect(resolveFollowUpSequenceId(null, paused("default"))).toBeNull();
    expect(resolveFollowUpSequenceId(paused("override"), paused("default"))).toBeNull();
  });
});
