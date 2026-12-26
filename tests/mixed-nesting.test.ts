import MarkdownIt from "markdown-it";
import * as parse5 from "parse5";
import type { DefaultTreeAdapterTypes } from "parse5";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_HTML_RENDER_POLICY,
  buildSanitizeAllowlist,
  markdownItHtml,
  preprocessMixedHtmlMarkdown,
  renderMarkdownWithHtml,
  sanitizeHtmlFragment
} from "../src/index.js";
import { createFragmentFromNodes, normalizeChildNodes } from "../src/sanitizer/tree-normalize.js";

describe("8 类 Markdown ↔ HTML 双向混合嵌套矩阵（C31）", () => {
  it("带空行的 HTML 容器内正确解析标题、加粗与代码块", () => {
    const md = new MarkdownIt({ html: true }).use(markdownItHtml);
    const source = [
      '<div align="center">',
      "",
      "# 墨呈文档",
      "",
      "**一稿多式**，即写即呈",
      "",
      "```html",
      "<span>示例代码</span>",
      "```",
      "",
      "</div>"
    ].join("\n");

    const { html } = renderMarkdownWithHtml(source, md);
    expect(html).toContain('<div align="center">');
    expect(html).toContain("<h1>墨呈文档</h1>");
    expect(html).toContain("<strong>一稿多式</strong>");
    expect(html).toContain("&lt;span&gt;示例代码&lt;/span&gt;");
    expect(html).not.toContain("<span>示例代码</span>");
  });

  it("无空行容器与 4 空格美化缩进剥离，避免被误判为缩进代码块", () => {
    const md = new MarkdownIt({ html: true }).use(markdownItHtml);
    const source = [
      "<details>",
      "<summary>点击展开 **详情**</summary>",
      "    - 条目一",
      "    - 条目二",
      "</details>",
      "",
      '<div align="center">',
      "    # 缩进标题",
      "    **缩进加粗**",
      "</div>"
    ].join("\n");

    const { html } = renderMarkdownWithHtml(source, md);
    expect(html).toContain("<details>");
    expect(html).toContain("<strong>详情</strong>");
    expect(html).toContain("<li>条目一</li>");
    expect(html).toContain("<li>条目二</li>");
    expect(html).toContain("<h1>缩进标题</h1>");
    expect(html).toContain("<strong>缩进加粗</strong>");
    expect(html).not.toContain("<pre><code># 缩进标题");
  });

  it("支持 markdown=\"1\" / \"block\" / \"span\" 并剥离辅助 markdown 属性", () => {
    const md = new MarkdownIt({ html: true }).use(markdownItHtml);
    const source = [
      '<section markdown="1">',
      "## 小节标题",
      "段落内容含 **重点**",
      "</section>",
      "",
      '<div markdown="span">行内 `code` 与 **强调**</div>'
    ].join("\n");

    const { html } = renderMarkdownWithHtml(source, md);
    expect(html).toContain("<section>");
    expect(html).not.toContain('markdown="');
    expect(html).toContain("<h2>小节标题</h2>");
    expect(html).toContain("<strong>重点</strong>");
    expect(html).toContain("<code>code</code>");
    expect(html).toContain("<strong>强调</strong>");
  });

  it("严格豁免 <pre> / <code> / <style> / <svg> / <textarea> 与注释内部", () => {
    const source = [
      "<pre>",
      "    # 不应改动",
      "    **原样保留**",
      "</pre>",
      "",
      "<!--",
      "  <div align=\"center\">",
      "    # 注释内标题",
      "-->"
    ].join("\n");

    const processed = preprocessMixedHtmlMarkdown(source);
    expect(processed).toContain("    # 不应改动");
    expect(processed).toContain("    **原样保留**");
    expect(processed).toContain("    # 注释内标题");
  });

  it("Markdown 标题与加粗内嵌安全行内 HTML 正常保留样式", () => {
    const md = new MarkdownIt({ html: true }).use(markdownItHtml);
    const source = [
      '## <span style="color: #c0392b">核心</span> 架构 <sub>v2</sub>',
      "",
      "这是 **重要 <mark>高亮</mark>** 与 <kbd>⌘K</kbd>。"
    ].join("\n");

    const { html } = renderMarkdownWithHtml(source, md);
    expect(html).toContain('<h2><span style="color: #c0392b">核心</span> 架构 <sub>v2</sub></h2>');
    expect(html).toContain("<strong>重要 <mark>高亮</mark></strong>");
    expect(html).toContain("<kbd>⌘K</kbd>");
  });

  it("HTML 表格单元格混排并保护 URL 与属性中的下划线不被误解析为斜体", () => {
    const md = new MarkdownIt({ html: true }).use(markdownItHtml);
    const source = [
      "<table>",
      '  <tr><td width="50%"><img src="assets/demo_shot_v1.png" alt="a_b_c" width="100%"/><sub>说明 **加粗**</sub></td></tr>',
      "</table>"
    ].join("\n");

    const { html } = renderMarkdownWithHtml(source, md);
    expect(html).toContain('src="assets/demo_shot_v1.png"');
    expect(html).toContain('alt="a_b_c"');
    expect(html).toContain("<sub>说明 <strong>加粗</strong></sub>");
    expect(html).not.toContain("<em>shot</em>");
  });

  it("修复非法嵌套：<a> 套 <a> 降级为 <span>，重复标题归并，未闭合标签平衡封口", () => {
    // 1. HTML5 解析器自动拆散嵌套 <a> 时保持安全闭合且不丢失外部 rel
    const html5Split = sanitizeHtmlFragment(
      '<a href="https://example.com">外层<a href="https://evil.example">内层</a></a>'
    );
    expect(html5Split.html).toContain('href="https://example.com" rel="noopener noreferrer"');
    expect(html5Split.html).toContain('href="https://evil.example" rel="noopener noreferrer"');

    // 2. AST 层直接存在嵌套 <a> 时强制降级为 <span> 并产出 NESTED_ANCHOR_UNWRAPPED
    const innerAnchor: DefaultTreeAdapterTypes.Element = {
      nodeName: "a",
      tagName: "a",
      attrs: [{ name: "href", value: "https://evil.example" }],
      namespaceURI: "http://www.w3.org/1999/xhtml" as DefaultTreeAdapterTypes.Element["namespaceURI"],
      parentNode: null,
      childNodes: [{ nodeName: "#text", value: "内层", parentNode: null }]
    };
    const outerAnchor: DefaultTreeAdapterTypes.Element = {
      nodeName: "a",
      tagName: "a",
      attrs: [{ name: "href", value: "https://example.com" }],
      namespaceURI: "http://www.w3.org/1999/xhtml" as DefaultTreeAdapterTypes.Element["namespaceURI"],
      parentNode: null,
      childNodes: [{ nodeName: "#text", value: "外层", parentNode: null }, innerAnchor]
    };
    const diagnostics: Array<{ code: string }> = [];
    const normalized = normalizeChildNodes(
      [outerAnchor],
      {
        policy: { ...DEFAULT_HTML_RENDER_POLICY },
        allowlist: buildSanitizeAllowlist(),
        ids: new Set(),
        diagnostics: diagnostics as never,
        inExplicitHtmlBlock: false,
        inAnchor: false,
        inHeading: false,
        inSvg: false,
        skipInlineMarkdown: false,
        nextScopeId: () => "hb-1"
      },
      0
    );
    const serialized = parse5.serialize(createFragmentFromNodes(normalized));
    expect(serialized).toContain('href="https://example.com"');
    expect(serialized).toContain('<span class="md-html-unwrapped-link">内层</span>');
    expect(serialized.match(/<a\b/gu)?.length).toBe(1);
    expect(diagnostics.some((d) => d.code === "NESTED_ANCHOR_UNWRAPPED")).toBe(true);

    const dupHeading = sanitizeHtmlFragment("<h1># 重复井号</h1>");
    expect(dupHeading.html).toBe("<h1>重复井号</h1>");

    const nestedHeading = sanitizeHtmlFragment("<h2><h2>内层标题</h2></h2>");
    expect(nestedHeading.html).toBe("<h2>内层标题</h2>");

    const unclosed = sanitizeHtmlFragment('<div align="center"><p>未闭合段落<b>加粗');
    expect(unclosed.html).toBe('<div align="center"><p>未闭合段落<b>加粗</b></p></div>');
  });

  it("allowMarkdownInHtml 关闭时不改写无空行 HTML 容器", () => {
    const source = "<div>\n    # 标题\n</div>";
    expect(preprocessMixedHtmlMarkdown(source, { allowMarkdownInHtml: false })).toBe(source);
    expect(preprocessMixedHtmlMarkdown(source, { rawHtml: "off" })).toBe(source);
  });

  it("缓存的 MarkdownIt 实例在连续多请求间重置 hb-1 并隔离 imageSourceMap 与 detailsMode", () => {
    const md = new MarkdownIt({ html: true }).use(markdownItHtml);
    const source = [
      "```html preview",
      '<img src="a.png" alt="图">',
      "<details><summary>展开</summary><p>内容</p></details>",
      "```"
    ].join("\n");

    const first = renderMarkdownWithHtml(source, md, {
      policy: { detailsMode: "native" },
      imageSourceMap: new Map([["a.png", "data:image/png;base64,FIRST"]])
    });
    const second = renderMarkdownWithHtml(source, md, {
      policy: { detailsMode: "expand-all" },
      imageSourceMap: new Map([["a.png", "data:image/png;base64,SECOND"]])
    });

    expect(first.html).toContain('data-md-html-scope="hb-1"');
    expect(first.html).toContain('src="data:image/png;base64,FIRST"');
    expect(first.html).not.toContain('open=""');

    expect(second.html).toContain('data-md-html-scope="hb-1"');
    expect(second.html).toContain('src="data:image/png;base64,SECOND"');
    expect(second.html).toContain('open=""');
    expect(second.html).not.toContain("FIRST");
  });

  it("HTML 安全容器内 4 空格美化缩进的代码围栏可正常闭合，不吞没后续正文", () => {
    const md = new MarkdownIt({ html: true }).use(markdownItHtml);
    const source = [
      '<div align="center">',
      "    ```ts",
      "    const x = 1;",
      "    ```",
      "",
      "    围栏后的正常段落 **必须保留**",
      "</div>"
    ].join("\n");

    const { html } = renderMarkdownWithHtml(source, md);
    expect(html).toContain('class="language-ts"');
    expect(html).toContain("const x = 1;");
    expect(html).toContain("<strong>必须保留</strong>");
    expect(html).not.toContain("围栏后的正常段落 **必须保留**");
  });

  it("仅对原生 html_block 内文本补全行内 Markdown，杜绝容器内 Markdown 段落与表格 foster 节点被二次渲染", () => {
    const md = new MarkdownIt({ breaks: true, html: false }).use(markdownItHtml, {
      policy: {
        rawHtml: "safe",
        fencedHtml: "explicit",
        allowMarkdownInHtml: true,
        fixCjkEmphasis: true
      }
    });

    // 1. div 内空行后的 Markdown 段落转义星号不被二次加粗
    const divEscaped = renderMarkdownWithHtml(
      ["<div>", "", String.raw`\*\*提示：\*\*1. 转义`, "", "</div>"].join("\n"),
      md
    ).html;
    expect(divEscaped).toContain("<p>**提示：**1. 转义</p>");
    expect(divEscaped).not.toContain("<strong>");

    // 2. table foster parenting 移出的 Markdown 段落不被二次加粗
    const tableFoster = renderMarkdownWithHtml(
      ["<table>", "", String.raw`\*\*不应加粗\*\*`, "", "</table>"].join("\n"),
      md
    ).html;
    expect(tableFoster).toContain("<p>**不应加粗**</p>");
    expect(tableFoster).not.toContain("<strong>");

    // 3. details 中 summary 原生 HTML 行内 Markdown 生效，紧邻的块级 $$ 公式不被拆开二次加粗或注入 <br><br>
    const detailsMixed = renderMarkdownWithHtml(
      [
        "<details>",
        "<summary>点击展开 **详情**</summary>",
        "",
        "$$",
        "a**b：**1",
        "$$",
        "",
        "</details>"
      ].join("\n"),
      md
    ).html;
    expect(detailsMixed).toContain("<summary>点击展开 <strong>详情</strong></summary>");
    expect(detailsMixed).toContain("<p>$$<br>\na**b：**1<br>\n$$</p>");
    expect(detailsMixed).not.toContain("<br><br>");
    expect(detailsMixed).not.toContain("<strong>b：</strong>");

    // 4. breaks: true / false 双模式下合法混合容器、块内转义与 details 混排矩阵
    for (const breaks of [true, false]) {
      const mdDual = new MarkdownIt({ breaks, html: false }).use(markdownItHtml, {
        policy: {
          rawHtml: "safe",
          fencedHtml: "explicit",
          allowMarkdownInHtml: true,
          fixCjkEmphasis: true
        }
      });

      expect(renderMarkdownWithHtml("<div>**块内加粗**</div>", mdDual).html).toBe(
        "<div><strong>块内加粗</strong></div>"
      );
      expect(
        renderMarkdownWithHtml("<table><tr><td>**单元格加粗**</td></tr></table>", mdDual).html
      ).toContain("<td><strong>单元格加粗</strong></td>");
      expect(
        renderMarkdownWithHtml("<details><summary>**标题**</summary>内容</details>", mdDual).html
      ).toBe("<details><summary><strong>标题</strong></summary>内容</details>");
      const detailsBody = renderMarkdownWithHtml(
        "<details><summary>口径说明</summary>\n\n分母为**应检人数**\n\n</details>",
        mdDual
      ).html;
      expect(detailsBody).toContain("<summary>口径说明</summary>");
      expect(detailsBody).toContain("<p>分母为<strong>应检人数</strong></p>");
      expect(detailsBody).not.toContain("<br><br>");
      expect(renderMarkdownWithHtml(String.raw`<div>\*\*块内转义\*\*</div>`, mdDual).html).toBe(
        "<div>**块内转义**</div>"
      );
      expect(
        renderMarkdownWithHtml("<div>\n普通文字 **提示：**1. 说明\n</div>", mdDual).html
      ).toBe("<div>\n普通文字 <strong>提示：</strong>1. 说明\n</div>");
    }

    // 4.1 伪造内部私有标记属性不得触发二次加粗，且非白名单 data-* 属性被彻底剥离
    const forgedAttrMd = [
      String.raw`<span data-md-html-raw="1" data-md-raw-html="true" data-md-inline-md="1" data-md-html-scope="hb-1">\*\*提示：\*\*1.</span>`,
      "",
      String.raw`<p data-md-html-raw="1" data-md-inline-md="1">\*\*伪造段落：\*\*1.</p>`
    ].join("\n");
    const forgedOut = renderMarkdownWithHtml(forgedAttrMd, md).html;
    expect(forgedOut).not.toContain("<strong>");
    expect(forgedOut).not.toContain("data-md-html-raw");
    expect(forgedOut).not.toContain("data-md-raw-html");
    expect(forgedOut).not.toContain("data-md-inline-md");

    // 5. 外层包装 md.render（模拟 markdownItTheme 前置 <article>）时正确平移 html_block 偏移
    const themedMd = new MarkdownIt({ breaks: true, html: false }).use(markdownItHtml, {
      policy: {
        rawHtml: "safe",
        fencedHtml: "explicit",
        allowMarkdownInHtml: true,
        fixCjkEmphasis: true
      }
    });
    const baseRender = themedMd.render.bind(themedMd);
    themedMd.render = (source: string, env?: Record<string, unknown>) =>
      `<article id="write">\n${baseRender(source, env)}</article>\n`;

    const themedOut = renderMarkdownWithHtml(
      [
        "<details>",
        "<summary>点击展开 **详情**</summary>",
        "",
        String.raw`\*\*提示：\*\*1. 转义`,
        "",
        "</details>"
      ].join("\n"),
      themedMd
    ).html;
    expect(themedOut).toContain("<summary>点击展开 <strong>详情</strong></summary>");
    expect(themedOut).toContain("<p>**提示：**1. 转义</p>");
    expect(themedOut).not.toContain("<strong>提示：</strong>");
  });
});
