import MarkdownIt from "markdown-it";
import { describe, expect, it } from "vitest";
import {
  isFenceClose,
  markdownItHtml,
  parseFenceOpen,
  parseHtmlFenceInfo,
  renderMarkdownWithHtml,
  shouldRenderHtmlFence
} from "../src/index.js";

describe("词法围栏保护扫描器与显式 HTML 渲染围栏（C30）", () => {
  it("严格遵循 CommonMark 解析围栏开闭边界", () => {
    const backtick = parseFenceOpen("```html preview");
    expect(backtick).toEqual({
      marker: "`",
      length: 3,
      infoString: "html preview",
      langToken: "html"
    });
    expect(isFenceClose("```", backtick!)).toBe(true);
    expect(isFenceClose("````", backtick!)).toBe(true);
    expect(isFenceClose("~~~", backtick!)).toBe(false);
    expect(isFenceClose("```html", backtick!)).toBe(false);

    // 反引号围栏 infoString 中不能再含反引号
    expect(parseFenceOpen("```html `inline`")).toBeNull();

    const tilde = parseFenceOpen("~~~~{=html}");
    expect(tilde?.marker).toBe("~");
    expect(tilde?.length).toBe(4);
    expect(isFenceClose("~~~", tilde!)).toBe(false);
    expect(isFenceClose("~~~~", tilde!)).toBe(true);
  });

  it("解析显式渲染围栏参数并与 block-styler 规则同源", () => {
    const plain = parseHtmlFenceInfo("html");
    expect(plain.isPlainHtmlFence).toBe(true);
    expect(plain.isExplicitHtmlRenderFence).toBe(false);

    const preview = parseHtmlFenceInfo('html preview title="演示卡片"');
    expect(preview.isExplicitHtmlRenderFence).toBe(true);
    expect(preview.isPlainHtmlFence).toBe(false);
    expect(preview.flags).toEqual({ preview: true, title: "演示卡片" });

    expect(parseHtmlFenceInfo("html render=true").isExplicitHtmlRenderFence).toBe(true);
    expect(parseHtmlFenceInfo("html render=false").isExplicitHtmlRenderFence).toBe(false);
    expect(parseHtmlFenceInfo("html-preview").isExplicitHtmlRenderFence).toBe(true);
    expect(parseHtmlFenceInfo("html-render").isExplicitHtmlRenderFence).toBe(true);
    expect(parseHtmlFenceInfo("{=html}").isExplicitHtmlRenderFence).toBe(true);

    // 其他语言永远不被识别为 HTML 渲染围栏
    for (const other of ["xml", "jsx", "tsx", "vue", "markdown", "svg"]) {
      const parsed = parseHtmlFenceInfo(other);
      expect(parsed.isExplicitHtmlRenderFence).toBe(false);
      expect(parsed.isPlainHtmlFence).toBe(false);
      expect(shouldRenderHtmlFence(parsed, "render-all")).toBe(false);
    }
  });

  it("默认 explicit 模式下普通 ```html、xml、jsx、markdown 与行内反引号 100% 保持源码高亮", () => {
    const md = new MarkdownIt({ html: true }).use(markdownItHtml);
    const source = [
      "行内示例：`<div style=\"color:red\">文本</div>`。",
      "",
      "```html",
      '<div style="color:red">不应被渲染</div>',
      "```",
      "",
      "```xml",
      "<root><item>XML</item></root>",
      "```",
      "",
      "```jsx",
      "<Card title=\"JSX\" />",
      "```",
      "",
      "```markdown",
      "<div align=\"center\"># 示例</div>",
      "```"
    ].join("\n");

    const { html } = renderMarkdownWithHtml(source, md);
    expect(html).not.toContain('class="md-html-block"');
    expect(html).toContain('class="language-html"');
    expect(html).toContain('&lt;div style="color:red"&gt;不应被渲染&lt;/div&gt;');
    expect(html).toContain('class="language-xml"');
    expect(html).toContain('class="language-jsx"');
    expect(html).toContain('class="language-markdown"');
  });

  it("显式渲染围栏输出 .md-html-block 且不做内部 Markdown 误转换", () => {
    const md = new MarkdownIt({ html: true }).use(markdownItHtml);
    const source = [
      "```html preview",
      '<div class="card">**保留原样**</div>',
      "```",
      "",
      "```html render",
      '<section style="padding: 8px">渲染块</section>',
      "```",
      "",
      "```html-preview",
      '<p style="color: #1f5463">短别名块</p>',
      "```",
      "",
      "```{=html}",
      "<div data-callout=\"ok\">Pandoc 风格</div>",
      "```"
    ].join("\n");

    const { html } = renderMarkdownWithHtml(source, md);
    expect(html).toContain('data-md-html-scope="hb-1"');
    expect(html).toContain('data-md-html-scope="hb-2"');
    expect(html).toContain('data-md-html-scope="hb-3"');
    expect(html).toContain('data-md-html-scope="hb-4"');
    // 显式渲染围栏内部不应把 **保留原样** 转成 <strong>
    expect(html).toContain("**保留原样**");
    expect(html).not.toContain("<strong>保留原样</strong>");
  });

  it("fencedHtml 三档模式（code / explicit / render-all）严格按契约切换", () => {
    const source = [
      "```html",
      '<div style="color: blue">普通块</div>',
      "```",
      "",
      "```html preview",
      '<div style="color: green">显式块</div>',
      "```"
    ].join("\n");

    const codeMd = new MarkdownIt({ html: false }).use(markdownItHtml, {
      policy: { rawHtml: "off", fencedHtml: "code" }
    });
    const codeHtml = renderMarkdownWithHtml(source, codeMd, {
      policy: { rawHtml: "off", fencedHtml: "code" }
    }).html;
    expect(codeHtml).not.toContain('class="md-html-block"');
    expect(codeHtml).toContain("&lt;div style=&quot;color: blue&quot;&gt;普通块&lt;/div&gt;");
    expect(codeHtml).toContain("&lt;div style=&quot;color: green&quot;&gt;显式块&lt;/div&gt;");

    const renderAllMd = new MarkdownIt({ html: true }).use(markdownItHtml, {
      policy: { fencedHtml: "render-all" }
    });
    const renderAllHtml = renderMarkdownWithHtml(source, renderAllMd, {
      policy: { fencedHtml: "render-all" }
    }).html;
    expect(renderAllHtml).toContain('data-md-html-scope="hb-1"');
    expect(renderAllHtml).toContain('data-md-html-scope="hb-2"');
    expect(renderAllHtml).not.toContain('class="language-html"');
  });
});
