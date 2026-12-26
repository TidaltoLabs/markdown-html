import MarkdownIt from "markdown-it";
import { describe, expect, it } from "vitest";
import {
  markdownItHtml,
  renderMarkdownWithHtml,
  sanitizeHtmlFragment,
  summarizeHtmlDiagnostics
} from "../src/index.js";

describe("红队安全测试与大规模性能基准（AGENTS §6.3 / U3）", () => {
  it("彻底拦截高危标签、事件属性与混淆协议", () => {
    const attacks = [
      '<script>alert(1)</script><p>ok</p>',
      '<iframe src="https://evil.example"></iframe>',
      '<object data="evil.swf"></object>',
      '<embed src="evil.swf">',
      '<form action="https://evil.example"><input type="text" name="pw"></form>',
      '<img src="x" onerror="alert(1)">',
      '<a href="JaVaScRiPt:alert(1)">坏链</a>',
      '<a href="&#106;&#97;&#118;&#97;&#115;&#99;&#114;&#105;&#112;&#116;&#58;alert(1)">实体绕过</a>',
      '<a href="vbscript:msgbox(1)">VBS</a>',
      '<img src="data:text/html,<script>alert(1)</script>">',
      '<img src="data:image/svg+xml;utf8,<svg onload=alert(1)></svg>">',
      '<base href="https://evil.example/">',
      '<meta http-equiv="refresh" content="0;url=https://evil.example">',
      '<link rel="stylesheet" href="https://evil.example/evil.css">'
    ];

    for (const payload of attacks) {
      const { html } = sanitizeHtmlFragment(payload);
      expect(html).not.toMatch(/<script|<iframe|<object|<embed|<form|<base|<meta|<link|onerror=|onload=|javascript:|vbscript:|data:text\/html/iu);
    }
  });

  it("免疫 CSS 注释混淆、Unicode 转义、image-set、expression 与越界定位", () => {
    const payloads = [
      '<div style="background: u/*x*/rl(https://evil.example/a.png)">1</div>',
      '<div style="background: u\\72l(https://evil.example/a.png)">2</div>',
      '<div style="background-image: image-set(url(a.png) 1x)">3</div>',
      '<div style="width: expression(alert(1))">4</div>',
      '<div style="position: fixed; z-index: 99999; top: 0">5</div>',
      '<div style="--evil: url(https://evil.example)">6</div>'
    ];

    for (const payload of payloads) {
      const { html } = sanitizeHtmlFragment(payload);
      expect(html).not.toMatch(/url\(|image-set|expression|fixed|99999|--evil|evil\.example/iu);
    }

    const md = new MarkdownIt({ html: true }).use(markdownItHtml);
    const scopedObfuscated = renderMarkdownWithHtml(
      [
        "```html preview",
        "<style>",
        ".a { background: u/*x*/rl(https://evil.example/1.png); }",
        ".b { background: u\\72l(https://evil.example/2.png); }",
        ".c { background: \\75\\72\\6c (https://evil.example/3.png); }",
        ".d { background: u\\r\\l(https://evil.example/4.png); }",
        "</style>",
        "<p>安全</p>",
        "```"
      ].join("\n"),
      md
    );
    expect(scopedObfuscated.html).not.toContain("evil.example");
    expect(scopedObfuscated.html).toContain("<p>安全</p>");

    // 拦截 </style> 逃逸、<!-- 注释逃逸、畸形 Raw 选择器与 @media 前导混淆
    const breakout = renderMarkdownWithHtml(
      [
        "```html preview",
        "<style>",
        '.escape { color: #111; } </style><script>alert("breakout")</script><style>',
        '.comment { content: "<!--"; color: red; }',
        "@media (min-width: u/*x*/rl(https://evil.example/m.css)) { .x { color: red; } }",
        '.data-bg { background-image: linear-gradient(red, blue), data:image/png;base64,AAA; }',
        '.escaped-fn { background-image: \\6c inear-gradient(red, blue); }',
        "</style>",
        "<p>安全正文</p>",
        "```"
      ].join("\n"),
      md
    );
    expect(breakout.html).not.toContain("<script");
    expect(breakout.html).not.toContain("evil.example");
    expect(breakout.html).not.toContain("data:image/png");
    expect(breakout.html).toContain("<p>安全正文</p>");

    // 命名实体混淆协议 & 协议相对外链 rel 加固
    const entityUri = sanitizeHtmlFragment(
      '<a href="java&tab;script&colon;alert(1)">坏链</a><a href="//example.com/path">外链</a>'
    );
    expect(entityUri.html).not.toContain("javascript:");
    expect(entityUri.html).not.toContain('href="java');
    expect(entityUri.html).toContain('href="//example.com/path" rel="noopener noreferrer"');

    // data:image/svg+xml 深度清洗：DOCTYPE / ENTITY / @import / url() / animateMotion / 数字实体 / 递归 SVG
    const svgAttacks = [
      '<!DOCTYPE svg [<!ENTITY xxe "bad">]><svg xmlns="http://www.w3.org/2000/svg"></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><style>@import "https://evil.example/a.css";</style></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><style>rect { fill: url(https://evil.example/a); }</style></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><animateMotion path="M0,0 L10,10"/></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><a href="&#106;avascript:alert(1)"><rect/></a></svg>',
      '<svg xmlns="http://www.w3.org/2000/svg"><image href="data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="/></svg>'
    ];
    for (const svg of svgAttacks) {
      const uri = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
      const cleaned = sanitizeHtmlFragment(`<img src="${uri}" alt="svg">`);
      expect(cleaned.html).not.toContain("data:image/svg+xml");
    }
  });

  it("阻断恶意内联 SVG（foreignObject / animate / 外部 href / on*）并保留静态矢量", () => {
    const raw = [
      '<svg width="24" height="24" viewBox="0 0 24 24">',
      '  <circle cx="12" cy="12" r="10" fill="#1f5463" onclick="alert(1)"/>',
      '  <foreignObject><div>恶意嵌入</div></foreignObject>',
      '  <animate attributeName="x" from="0" to="10"/>',
      '  <a xlink:href="javascript:alert(1)"><path d="M0 0"/></a>',
      "</svg>"
    ].join("\n");

    const { html } = sanitizeHtmlFragment(raw);
    expect(html).toContain("<svg");
    expect(html).toContain('viewBox="0 0 24 24"');
    expect(html).toContain("<circle");
    expect(html).not.toContain("onclick");
    expect(html).not.toContain("foreignobject");
    expect(html).not.toContain("animate");
    expect(html).not.toContain("javascript:");
  });

  it("拒绝用户伪造的 data-md-html-scoped 属性绕过 Scoped CSS 校验", () => {
    const md = new MarkdownIt({ html: true }).use(markdownItHtml);
    const source = [
      "```html preview",
      '<style data-md-html-scoped="hb-1">body { background: url(https://evil.example/x.png); position: fixed; }</style>',
      "<p>卡片内容</p>",
      "```"
    ].join("\n");

    const { html } = renderMarkdownWithHtml(source, md);
    expect(html).not.toContain("url(");
    expect(html).not.toContain("position: fixed");
    expect(html).toContain("<p>卡片内容</p>");
  });

  it("超深嵌套 HTML 自动展平且不发生栈溢出", () => {
    const depth = 90;
    const raw = `${"<div>".repeat(depth)}<span>核心文本</span>${"</div>".repeat(depth)}`;
    const result = sanitizeHtmlFragment(raw, { policy: { maxNestingDepth: 20 } });
    expect(result.html).toContain("核心文本");
    expect(result.html.match(/<div\b/gu)?.length).toBeLessThanOrEqual(21);
    expect(result.diagnostics.some((d) => d.code === "HTML_MAX_DEPTH_EXCEEDED")).toBe(true);
  });

  it("大规模混合容器文档解析性能基准（验证 U3）", () => {
    const block = [
      '<div align="center">',
      "    ### 章节",
      "    说明含 **加粗** 与 `code`",
      "</div>",
      "",
      "```html",
      '<div style="color:red">示例源码</div>',
      "```",
      ""
    ].join("\n");
    const largeDoc = block.repeat(120);
    const md = new MarkdownIt({ html: true }).use(markdownItHtml);

    const started = performance.now();
    const { html } = renderMarkdownWithHtml(largeDoc, md);
    const elapsedMs = performance.now() - started;

    expect(html.length).toBeGreaterThan(largeDoc.length * 0.5);
    expect(elapsedMs).toBeLessThan(3000);
  });

  it("确定性 HTML 卡片白名单、嵌套 details 展开与脱敏结构化诊断回归锁定", () => {
    const md = new MarkdownIt({ html: true }).use(markdownItHtml);
    const canaryUrl = "https://canary-secret-token-9876.invalid/p.png";
    const canaryAttr = "oncanary_secret_attr_5432";
    const canaryVar = "--canary-secret-var-1111";

    const doc = [
      "```html preview",
      "<style>",
      "@import url('" + canaryUrl + "');",
      ".grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 12px; }",
      ".card { border-radius: 10px; background-image: linear-gradient(135deg, #1f5463, #2c7a7b); break-inside: avoid; page-break-inside: avoid; }",
      ".evil { position: fixed; z-index: 99999; " + canaryVar + ": red; background-image: image(a.png); background: -moz-element(#x); width: expression(alert(1)); }",
      "</style>",
      '<div class="grid"><div class="card" ' + canaryAttr + '="alert(1)">子卡片 A</div></div>',
      "```",
      "",
      '<script>window.canary = "CANARY_SCRIPT_2222";</script>',
      '<a href="javascript:CANARY_JS_3333">坏链</a>',
      '<div id="dup-canary-4444">1</div><div id="dup-canary-4444">2</div>',
      "",
      "<details>",
      "  <summary>外层折叠</summary>",
      "  <details>",
      "    <summary>内层嵌套折叠</summary>",
      '    <p>嵌套正文</p>',
      "  </details>",
      "</details>"
    ].join("\n");

    const res = renderMarkdownWithHtml(doc, md, {
      policy: { detailsMode: "expand-all" }
    });

    // 允许的卡片 CSS 与作用域前缀
    expect(res.html).toContain('data-md-html-scope="hb-1"');
    expect(res.html).toContain("grid-template-columns:");
    expect(res.html).toContain("border-radius: 10px");
    expect(res.html).toContain("linear-gradient(");
    expect(res.html).toContain("break-inside: avoid");
    expect(res.html).toContain("page-break-inside: avoid");
    // 阻断的危险 CSS / HTML
    expect(res.html).not.toContain("@import");
    expect(res.html).not.toContain("position: fixed");
    expect(res.html).not.toContain("99999");
    expect(res.html).not.toContain("expression(");
    expect(res.html).not.toContain("-moz-element");
    expect(res.html).not.toContain("image(");
    expect(res.html).not.toContain("<script");
    expect(res.html).not.toContain("javascript:");
    // 嵌套 details 内外均展开
    expect(res.html.match(/<details open="">/gu) ?? []).toHaveLength(2);

    // 脱敏诊断校验：零回显金丝雀敏感原文
    const diagJson = JSON.stringify(res.diagnostics);
    for (const secret of [
      canaryUrl,
      canaryAttr,
      canaryVar,
      "CANARY_SCRIPT_2222",
      "CANARY_JS_3333",
      "dup-canary-4444"
    ]) {
      expect(res.html).not.toContain(secret.replace("dup-canary-4444", "dup-canary-4444-never"));
      expect(diagJson).not.toContain(secret);
    }

    const summary = summarizeHtmlDiagnostics(res.diagnostics);
    expect(summary.total).toBe(res.diagnostics.length);
    const catSum =
      summary.categories.blockedTags +
      summary.categories.blockedEventAttrs +
      summary.categories.blockedUrls +
      summary.categories.blockedCss +
      summary.categories.otherBlocked;
    expect(summary.blockedTotal).toBe(catSum);
    expect(summary.categories.blockedTags).toBeGreaterThanOrEqual(1);
    expect(summary.categories.blockedEventAttrs).toBeGreaterThanOrEqual(1);
    expect(summary.categories.blockedUrls).toBeGreaterThanOrEqual(1);
    expect(summary.categories.blockedCss).toBeGreaterThanOrEqual(5);
    expect(summary.byCode["HTML_DUPLICATE_ID_DEDUPED"]).toBe(1);
  });
});
