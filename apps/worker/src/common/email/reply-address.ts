import { createHmac, timingSafeEqual } from "crypto";

// Per-message Reply-To addresses. Every follow-up email gets
// `<local>+<messageId>.<sig>@<domain>` (from RESEND_INBOUND_ADDRESS), so an
// inbound reply names the exact message it answers instead of being guessed
// from the sender's address, which is ambiguous when two businesses share a
// client. `sig` is an HMAC of the message id: only Nudge can mint a valid tag,
// so knowing a message id is not enough to fake a reply that stops a run.
// Resend receives mail for any username at the receiving domain.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SIG_HEX_LENGTH = 16; // 64 bits: far beyond guessing over email
// Derives a purpose-bound key so the raw secret is never used directly.
const KEY_LABEL = "nudge-reply-to-v1";

function signingKey(secret: string): Buffer {
  return createHmac("sha256", secret).update(KEY_LABEL).digest();
}

function sign(messageId: string, secret: string): string {
  return createHmac("sha256", signingKey(secret))
    .update(messageId.toLowerCase())
    .digest("hex")
    .slice(0, SIG_HEX_LENGTH);
}

function splitAddress(address: string): { local: string; domain: string } | null {
  const at = address.lastIndexOf("@");
  if (at <= 0 || at === address.length - 1) return null;
  return { local: address.slice(0, at), domain: address.slice(at + 1) };
}

/** Strips a display name: `"Acme <AP>" <a@b.com>` -> `a@b.com` (the last <...> wins). */
export function bareAddress(value: string): string {
  const matches = [...value.matchAll(/<([^<>]+)>/g)];
  return (matches.length ? matches[matches.length - 1][1] : value).trim();
}

/** Flattens recipient fields that may be arrays or comma-joined strings. */
export function recipientList(...fields: ReadonlyArray<string[] | string | undefined>): string[] {
  return fields
    .flatMap((field) => (field === undefined ? [] : [field].flat()))
    .flatMap((value) => value.split(","))
    .map((value) => value.trim())
    .filter(Boolean);
}

export function buildReplyToAddress(
  inboundAddress: string,
  messageId: string,
  secret: string,
): string {
  const parts = splitAddress(inboundAddress);
  if (!parts) throw new Error("RESEND_INBOUND_ADDRESS is not a valid email address");
  return `${parts.local}+${messageId}.${sign(messageId, secret)}@${parts.domain}`;
}

/**
 * Returns the message id from the first recipient shaped like
 * `<inbound local>+<uuid>.<valid sig>@<inbound domain>`, or null when none is
 * (an old email's plain Reply-To, a hand-typed address, or a forged tag).
 */
export function extractReplyMessageId(
  recipients: readonly string[],
  inboundAddress: string,
  secret: string,
): string | null {
  const inbound = splitAddress(inboundAddress);
  if (!inbound) return null;

  for (const recipient of recipients) {
    const parts = splitAddress(bareAddress(recipient));
    if (!parts || parts.domain.toLowerCase() !== inbound.domain.toLowerCase()) continue;

    const plus = parts.local.indexOf("+");
    if (plus === -1) continue;
    if (parts.local.slice(0, plus).toLowerCase() !== inbound.local.toLowerCase()) continue;

    const [id, sig, ...rest] = parts.local.slice(plus + 1).toLowerCase().split(".");
    if (rest.length || !id || !sig || !UUID.test(id) || sig.length !== SIG_HEX_LENGTH) continue;

    const expected = Buffer.from(sign(id, secret));
    if (timingSafeEqual(expected, Buffer.from(sig))) return id;
  }
  return null;
}
