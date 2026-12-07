import {
  bareAddress,
  buildReplyToAddress,
  extractReplyMessageId,
  recipientList,
} from "./reply-address";

const INBOUND = "replies@abc123.resend.app";
const SECRET = "a".repeat(64);
const ID = "3f2b8c1e-9d4a-4e6f-8b2a-1c3d5e7f9a0b";
const OTHER_ID = "11111111-2222-4333-8444-555555555555";

const tagged = (id = ID, secret = SECRET) => buildReplyToAddress(INBOUND, id, secret);

describe("reply-address", () => {
  describe("buildReplyToAddress", () => {
    it("tags the inbound address with the message id and a 16-hex signature", () => {
      expect(tagged()).toMatch(new RegExp(`^replies\\+${ID}\\.[0-9a-f]{16}@abc123\\.resend\\.app$`));
    });

    it("is deterministic per message and differs between messages", () => {
      expect(tagged()).toBe(tagged());
      expect(tagged(OTHER_ID).split(".")[1]).not.toBe(tagged().split(".")[1]);
    });

    it("rejects a malformed inbound address", () => {
      expect(() => buildReplyToAddress("not-an-address", ID, SECRET)).toThrow(/RESEND_INBOUND_ADDRESS/);
    });
  });

  describe("extractReplyMessageId", () => {
    it("round-trips the id from the address we built", () => {
      expect(extractReplyMessageId([tagged()], INBOUND, SECRET)).toBe(ID);
    });

    it("reads a recipient with a display name and different case", () => {
      const to = `"Nudge Replies" <${tagged().toUpperCase()}>`;
      expect(extractReplyMessageId([to], INBOUND, SECRET)).toBe(ID);
    });

    it("finds the tagged address among several recipients", () => {
      expect(extractReplyMessageId(["owner@acme.com", tagged()], INBOUND, SECRET)).toBe(ID);
    });

    it("returns null for the plain inbound address (emails sent before tagging)", () => {
      expect(extractReplyMessageId([INBOUND], INBOUND, SECRET)).toBeNull();
    });

    it("rejects a forged tag: right id, wrong or missing signature", () => {
      const sig = tagged().split(".")[1].slice(0, 16);
      const flipped = sig.replace(/^./, (c) => (c === "0" ? "1" : "0"));
      expect(extractReplyMessageId([`replies+${ID}.${flipped}@abc123.resend.app`], INBOUND, SECRET)).toBeNull();
      expect(extractReplyMessageId([`replies+${ID}@abc123.resend.app`], INBOUND, SECRET)).toBeNull();
    });

    it("rejects one message's signature reused for another id", () => {
      const sig = tagged().split(".")[1].slice(0, 16);
      expect(extractReplyMessageId([`replies+${OTHER_ID}.${sig}@abc123.resend.app`], INBOUND, SECRET)).toBeNull();
    });

    it("rejects a tag signed with another secret (e.g. after key rotation)", () => {
      expect(extractReplyMessageId([tagged(ID, "b".repeat(64))], INBOUND, SECRET)).toBeNull();
    });

    it("ignores a tag on another domain or another mailbox", () => {
      const local = tagged().split("@")[0];
      expect(extractReplyMessageId([`${local}@evil.com`], INBOUND, SECRET)).toBeNull();
      expect(extractReplyMessageId([local.replace("replies", "other") + "@abc123.resend.app"], INBOUND, SECRET)).toBeNull();
    });

    it("ignores a tag that is not a uuid", () => {
      expect(extractReplyMessageId(["replies+hello.0123456789abcdef@abc123.resend.app"], INBOUND, SECRET)).toBeNull();
    });
  });

  describe("bareAddress", () => {
    it("strips a display name", () => {
      expect(bareAddress("Acme AP <ap@acme.com>")).toBe("ap@acme.com");
      expect(bareAddress(" ap@acme.com ")).toBe("ap@acme.com");
    });

    it("uses the last angle-bracket group when the display name has brackets", () => {
      expect(bareAddress('"Acme <AP Dept>" <ap@acme.com>')).toBe("ap@acme.com");
    });
  });

  describe("recipientList", () => {
    it("merges to/cc/bcc, arrays and comma-joined strings", () => {
      expect(recipientList(["a@x.com"], "b@x.com, c@x.com", undefined, [" d@x.com "])).toEqual([
        "a@x.com",
        "b@x.com",
        "c@x.com",
        "d@x.com",
      ]);
    });
  });
});
