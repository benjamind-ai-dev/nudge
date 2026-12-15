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

  it("returns null when the override is paused and does NOT fall through to the default", () => {
    expect(resolveFollowUpSequenceId(paused("override"), active("default"))).toBeNull();
  });

  it("returns null when there is no override and no default", () => {
    expect(resolveFollowUpSequenceId(null, null)).toBeNull();
  });

  it("returns null when the default is paused and there is no override", () => {
    expect(resolveFollowUpSequenceId(null, paused("default"))).toBeNull();
    expect(resolveFollowUpSequenceId(paused("override"), paused("default"))).toBeNull();
  });
});
