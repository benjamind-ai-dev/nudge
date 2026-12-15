/**
 * Shared layout for the plain "something needs your attention" emails Nudge
 * sends to a business owner (bounce, spam complaint, failed send).
 * Every interpolated value is HTML-escaped here; callers pass raw strings.
 */

const TEXT_FONT = "-apple-system, 'Segoe UI', Helvetica, Arial, sans-serif";
const MONO_FONT = "ui-monospace, Menlo, Consolas, monospace";

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Whole dollars, e.g. 123456 cents -> "$1,235". */
export function formatWholeDollars(cents: number): string {
  return "$" + Math.round(cents / 100).toLocaleString("en-US");
}

export interface OwnerAlertDetails {
  customerName: string;
  invoiceNumber: string | null;
  amountDueCents: number;
  recipientEmail: string | null;
}

export interface OwnerAlertEmailInput {
  paragraphs: string[];
  details: OwnerAlertDetails;
  linkUrl: string;
  linkLabel: string;
}

function detailRow(label: string, valueHtml: string): string {
  return `<tr><td style="padding:2px 16px 2px 0;color:#7c818a;font-size:13px;">${label}</td><td style="padding:2px 0;color:#23262b;font-size:14px;">${valueHtml}</td></tr>`;
}

function mono(valueHtml: string, color = "#23262b"): string {
  return `<span style="font-family:${MONO_FONT};color:${color};">${valueHtml}</span>`;
}

export function renderOwnerAlertEmail(input: OwnerAlertEmailInput): string {
  const { details } = input;
  const rows = [
    detailRow("Customer", escapeHtml(details.customerName)),
    details.invoiceNumber
      ? detailRow("Invoice", mono(escapeHtml(details.invoiceNumber)))
      : "",
    detailRow(
      "Amount due",
      mono(escapeHtml(formatWholeDollars(details.amountDueCents)), "#a8483d"),
    ),
    details.recipientEmail
      ? detailRow("Sent to", mono(escapeHtml(details.recipientEmail)))
      : "",
  ].join("");

  const paragraphs = input.paragraphs
    .map(
      (p) =>
        `<p style="margin:0 0 16px;font-size:15px;line-height:1.55;color:#23262b;">${escapeHtml(p)}</p>`,
    )
    .join("");

  return `<!DOCTYPE html>
<html><body style="margin:0;padding:0;background:#f8f8f6;">
<div style="max-width:520px;margin:0 auto;padding:32px 24px;font-family:${TEXT_FONT};color:#23262b;font-weight:normal;">
${paragraphs}
<table role="presentation" style="border-collapse:collapse;margin:0 0 24px;">${rows}</table>
<p style="margin:0 0 24px;"><a href="${escapeHtml(input.linkUrl)}" style="color:#3f5f7f;font-size:15px;text-decoration:underline;">${escapeHtml(input.linkLabel)}</a></p>
<p style="margin:0;font-size:12px;color:#7c818a;">Sent by Nudge</p>
</div>
</body></html>`;
}
