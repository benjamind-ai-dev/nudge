import { describe, expect, it } from "vitest";
import { resolveFollowUpSequenceId } from "./resolve-follow-up";

const active = (id: string) => ({ id, isActive: true });
const paused = (id: string) => ({ id, isActive: false });

describe("resolveFollowUpSequenceId", () => {
  it("prefers an active customer override over the tier and the default", () => {
    expect(resolveFollowUpSequenceId(active("override"), active("tier"), active("default"))).toBe("override");
  });

  it("a paused override falls through to the customer's active tier sequence", () => {
    expect(resolveFollowUpSequenceId(paused("override"), active("tier"), active("default"))).toBe("tier");
  });

  it("a paused override with no tier sequence falls through to the default", () => {
    expect(resolveFollowUpSequenceId(paused("override"), null, active("default"))).toBe("default");
  });

  it("uses the active tier sequence when there is no override", () => {
    expect(resolveFollowUpSequenceId(null, active("tier"), active("default"))).toBe("tier");
  });

  it("a paused tier sequence resolves to none and does NOT fall through to the default", () => {
    expect(resolveFollowUpSequenceId(null, paused("tier"), active("default"))).toBeNull();
    expect(resolveFollowUpSequenceId(paused("override"), paused("tier"), active("default"))).toBeNull();
  });

  it("uses the default when the customer has no override and no tier sequence", () => {
    expect(resolveFollowUpSequenceId(null, null, active("default"))).toBe("default");
  });

  it("returns none when the default is paused or missing", () => {
    expect(resolveFollowUpSequenceId(null, null, paused("default"))).toBeNull();
    expect(resolveFollowUpSequenceId(null, null, null)).toBeNull();
  });
});
