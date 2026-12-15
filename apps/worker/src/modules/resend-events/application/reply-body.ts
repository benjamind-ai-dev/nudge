import type { ReceivedEmailContent } from "../domain/received-email.fetcher";

/** Stored when a reply arrives with no readable text; it is still a reply. */
export const EMPTY_REPLY_PLACEHOLDER = "(no message text)";

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

function decodeEntities(input: string): string {
  return input.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, body: string) => {
    if (body[0] === "#") {
      const code = body[1].toLowerCase() === "x" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    return ENTITIES[body.toLowerCase()] ?? match;
  });
}

export function htmlToPlainText(html: string): string {
  const stripped = html
    .replace(/<(script|style|head)[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<br\b[^>]*>|<(p|div)\b[^>]*>|<\/(p|div|li|tr|h[1-6]|blockquote)\s*>/gi, "\n")
    .replace(/<[^>]*>/g, " ");
  return decodeEntities(stripped)
    .replace(/[ \t\r\f\v]+/g, " ")
    .replace(/ ?\n ?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function resolveReplyBody(content: ReceivedEmailContent): string {
  const text = content.text?.trim();
  if (text) return text;
  const fromHtml = content.html ? htmlToPlainText(content.html) : "";
  return fromHtml || EMPTY_REPLY_PLACEHOLDER;
}
