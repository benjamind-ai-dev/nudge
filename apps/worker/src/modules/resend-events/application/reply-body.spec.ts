import { EMPTY_REPLY_PLACEHOLDER, htmlToPlainText, resolveReplyBody } from "./reply-body";

describe("htmlToPlainText", () => {
  it("strips tags, scripts and styles, decodes entities, collapses whitespace", () => {
    const html = "<style>p{}</style><div>Hi&nbsp;there,</div><p>We&#39;ll pay &amp; confirm &lt;Fri&gt;</p><script>x()</script>";
    expect(htmlToPlainText(html)).toBe("Hi there,\n\nWe'll pay & confirm <Fri>");
  });

  it("breaks lines on br with attributes and on opening p/div", () => {
    expect(htmlToPlainText('a<br class="x" />b<div>c</div><p style="y">d')).toBe("a\nb\nc\n\nd");
  });

  it("turns br into newlines", () => {
    expect(htmlToPlainText("a<br>b<br/>c")).toBe("a\nb\nc");
  });

  it("leaves unknown or invalid entities untouched", () => {
    expect(htmlToPlainText("&bogus; &#99999999;")).toBe("&bogus; &#99999999;");
  });
});

describe("resolveReplyBody", () => {
  it("prefers text", () => {
    expect(resolveReplyBody({ text: " paying friday ", html: "<p>other</p>" })).toBe("paying friday");
  });

  it("falls back to html when text is null or blank", () => {
    expect(resolveReplyBody({ text: null, html: "<p>paid</p>" })).toBe("paid");
    expect(resolveReplyBody({ text: "  ", html: "<p>paid</p>" })).toBe("paid");
  });

  it("returns a placeholder when there is no body", () => {
    expect(resolveReplyBody({ text: null, html: null })).toBe(EMPTY_REPLY_PLACEHOLDER);
    expect(resolveReplyBody({ text: "", html: "<div> </div>" })).toBe(EMPTY_REPLY_PLACEHOLDER);
  });
});
