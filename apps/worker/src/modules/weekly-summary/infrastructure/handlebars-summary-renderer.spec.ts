import { HandlebarsSummaryRenderer } from "./handlebars-summary-renderer";
import type { BusinessMetrics } from "../domain/business-metrics";

const baseMetrics: BusinessMetrics = {
  weekStartsAt: "2026-05-04",
  recoveredThisWeekCents: 1_280_000,
  recoveredPriorWeekCents: 1_040_000,
  invoicesCollectedCount: 14,
  avgDaysToPayThisWeek: 32,
  avgDaysToPayTrailing4Weeks: 38,
  currentlyOverdueCount: 9,
  topOverdueCustomers: [],
  flaggedRuns: [],
  activeSequencesCount: 12,
  top5OverdueInvoices: [
    { customerName: "Midwest Plastics", amountCents: 250_000, daysOverdue: 45, currentSequenceStep: 3 },
  ],
};

describe("HandlebarsSummaryRenderer", () => {
  const renderer = new HandlebarsSummaryRenderer();

  it("renders the AI paragraph when provided", () => {
    const out = renderer.render({
      businessName: "Sandra's Bakery",
      weekStartsAt: "2026-05-04",
      aiParagraph: "Recovery is up; chase Midwest Plastics this week.",
      metrics: baseMetrics,
      dashboardUrl: "https://app.nudge.io/dashboard",
    });
    expect(out.html).toContain("Recovery is up; chase Midwest Plastics this week.");
    expect(out.text).toContain("Recovery is up");
  });

  it("omits the AI paragraph when null", () => {
    const out = renderer.render({
      businessName: "Sandra's Bakery",
      weekStartsAt: "2026-05-04",
      aiParagraph: null,
      metrics: baseMetrics,
      dashboardUrl: "https://app.nudge.io/dashboard",
    });
    expect(out.html).not.toContain("Recovery is up");
  });

  it("renders the overdue invoices table", () => {
    const out = renderer.render({
      businessName: "Sandra's Bakery",
      weekStartsAt: "2026-05-04",
      aiParagraph: null,
      metrics: baseMetrics,
      dashboardUrl: "https://app.nudge.io/dashboard",
    });
    expect(out.html).toContain("Midwest Plastics");
    expect(out.html).toContain("$2,500");
    expect(out.html).not.toContain("2500.00");
    expect(out.html).toContain("45");
    expect(out.html).toContain('<th scope="col"');
  });

  it("formats summary money as whole dollars with thousands separators", () => {
    const out = renderer.render({
      businessName: "x",
      weekStartsAt: "2026-05-04",
      aiParagraph: null,
      metrics: baseMetrics,
      dashboardUrl: "x",
    });
    expect(out.html).toContain("$12,800");
    expect(out.html).not.toContain("12800");
    expect(out.text).toContain("Recovered this week: $12,800");
    expect(out.text).toContain("$2,500, 45 days overdue");
  });

  it("uses the same labels in the plain-text part as the HTML", () => {
    const out = renderer.render({
      businessName: "x",
      weekStartsAt: "2026-05-04",
      aiParagraph: null,
      metrics: baseMetrics,
      dashboardUrl: "x",
    });
    expect(out.text).toContain("Invoices paid: 14");
    expect(out.text).toContain("Average days to pay: 32");
    expect(out.text).toContain("Active follow-ups: 12");
  });

  it("shows average days to pay when it is 0, hides it when null", () => {
    const base = { businessName: "x", weekStartsAt: "2026-05-04", aiParagraph: null, dashboardUrl: "x" };
    const zero = renderer.render({ ...base, metrics: { ...baseMetrics, avgDaysToPayThisWeek: 0 } });
    expect(zero.html).toContain("Average days to pay");
    const none = renderer.render({ ...base, metrics: { ...baseMetrics, avgDaysToPayThisWeek: null } });
    expect(none.html).not.toContain("Average days to pay");
  });

  it("omits the table block when there are no overdue invoices", () => {
    const out = renderer.render({
      businessName: "Sandra's Bakery",
      weekStartsAt: "2026-05-04",
      aiParagraph: null,
      metrics: { ...baseMetrics, top5OverdueInvoices: [] },
      dashboardUrl: "https://app.nudge.io/dashboard",
    });
    expect(out.html).not.toContain("Top overdue invoices");
  });

  it("computes WoW delta when prior week is zero", () => {
    const out = renderer.render({
      businessName: "x",
      weekStartsAt: "2026-05-04",
      aiParagraph: null,
      metrics: { ...baseMetrics, recoveredPriorWeekCents: 0 },
      dashboardUrl: "x",
    });
    expect(out.html).toContain("(new)");
  });

  it("uses the new look: logo, accent button, red only on overdue amounts, fixed-width card, no old navy", () => {
    const out = renderer.render({
      businessName: "Sandra's Bakery",
      weekStartsAt: "2026-05-04",
      aiParagraph: null,
      metrics: baseMetrics,
      dashboardUrl: "https://app.nudge.io/dashboard",
    });
    expect(out.html).toContain('nudge<span style="color:#4a6a8a;">_</span>');
    expect(out.html).toContain('bgcolor="#3f5f7f"');
    expect(out.html).toContain('href="https://app.nudge.io/dashboard"');
    expect(out.html.match(/#a8483d/g)).toHaveLength(baseMetrics.top5OverdueInvoices.length);
    expect(out.html).toContain('width="600" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px;');
    expect(out.html).not.toContain("color-scheme");
    expect(out.html).not.toContain("#0d1b3d");
  });

  it("escapes business and customer names", () => {
    const out = renderer.render({
      businessName: "<b>Evil</b>",
      weekStartsAt: "2026-05-04",
      aiParagraph: null,
      metrics: {
        ...baseMetrics,
        top5OverdueInvoices: [{ customerName: "<i>x</i>", amountCents: 100, daysOverdue: 1, currentSequenceStep: null }],
      },
      dashboardUrl: "https://app.nudge.io/dashboard",
    });
    expect(out.html).not.toContain("<b>Evil</b>");
    expect(out.html).not.toContain("<i>x</i>");
  });
});
