import { describe, expect, it } from "vitest";
import {
  DOCX_HTML_SNAPSHOT_FENCE_LANG,
  prepareMarkdownForDocxHtml,
  sanitizeHtmlFragment
} from "../src/index.js";

describe("DOCX 分层混合 HTML 路由预处理器", () => {
  it("raw-text 模式保持原文不变且不生成快照占位", () => {
    const source = [
      "---",
      "title: 测试文档",
      "---",
      "",
      "```html preview",
      "<div class=\"card\">内容</div>",
      "```",
      "",
      "<div align=\"center\">居中</div>"
    ].join("\n");

    const result = prepareMarkdownForDocxHtml(source, { htmlMode: "raw-text" });
    expect(result.pandocMarkdown).toBe(source);
    expect(result.browserMarkdown).toBe(source);
    expect(result.snapshotBlocks).toEqual([]);
    expect(result.diagnostics).toEqual([]);
  });

  it("普通 html/xml/jsx 代码围栏与 Mermaid/ECharts 围栏双路原样保留", () => {
    const source = [
      "```html",
      "<div class=\"demo\"><script>alert(1)</script></div>",
      "```",
      "",
      "```xml",
      "<root><item/></root>",
      "```",
      "",
      "```mermaid",
      "flowchart LR",
      "  A --> B",
      "```"
    ].join("\n");

    const result = prepareMarkdownForDocxHtml(source);
    expect(result.snapshotBlocks).toHaveLength(0);
    expect(result.pandocMarkdown).toContain("```html\n<div class=\"demo\"><script>alert(1)</script></div>\n```");
    expect(result.browserMarkdown).toContain("```xml\n<root><item/></root>\n```");
    expect(result.pandocMarkdown).toContain("```mermaid");
  });

  it("显式 HTML 渲染围栏与内联 SVG 归为 A 类快照，双路序号严格一一对应", () => {
    const source = [
      "---",
      "title: 混合报告",
      "---",
      "",
      "```html preview",
      "<style>.badge { color: #1f5463; border-radius: 6px; }</style>",
      "<div class=\"badge\"><strong>重点提示</strong></div>",
      "```",
      "",
      "<svg viewBox=\"0 0 100 40\" width=\"100\" height=\"40\"><rect x=\"0\" y=\"0\" width=\"100\" height=\"40\" fill=\"#1f5463\"/></svg>"
    ].join("\n");

    const result = prepareMarkdownForDocxHtml(source);
    expect(result.snapshotBlocks).toHaveLength(2);
    expect(result.snapshotBlocks[0]?.id).toBe("docx-html-1");
    expect(result.snapshotBlocks[0]?.reason).toBe("explicit-fence");
    expect(result.snapshotBlocks[0]?.sanitizedHtml).toContain("data-md-html-scoped=\"hb-docx-1\"");
    expect(result.snapshotBlocks[1]?.id).toBe("docx-html-2");
    expect(result.snapshotBlocks[1]?.reason).toBe("inline-svg");
    expect(result.snapshotBlocks[1]?.sanitizedHtml).toContain("viewBox=\"0 0 100 40\"");

    // Front Matter 原样保留
    expect(result.pandocMarkdown.startsWith("---\ntitle: 混合报告\n---\n")).toBe(true);
    expect(result.browserMarkdown.startsWith("---\ntitle: 混合报告\n---\n")).toBe(true);

    // Pandoc 与浏览器双路占位符数量及 ID 完全一致
    expect(result.pandocMarkdown).toContain(`\`\`\`${DOCX_HTML_SNAPSHOT_FENCE_LANG}\n{"id":"docx-html-1"`);
    expect(result.pandocMarkdown).toContain(`\`\`\`${DOCX_HTML_SNAPSHOT_FENCE_LANG}\n{"id":"docx-html-2"`);
    expect(result.browserMarkdown).toContain('data-md-docx-html-snapshot="docx-html-1"');
    expect(result.browserMarkdown).toContain('data-md-docx-html-snapshot="docx-html-2"');
  });

  it("GitHub README 顶部居中 Hero 与连续徽章行归为 A 类快照且裁剪深色冗余图", () => {
    const source = [
      "<div align=\"center\">",
      "  <img src=\"assets/logo-light.png#gh-light-mode-only\" alt=\"Logo\">",
      "  <img src=\"assets/logo-dark.png#gh-dark-mode-only\" alt=\"Logo Dark\">",
      "  <p>",
      "    <a href=\"https://example.com\"><img src=\"https://img.shields.io/badge/a-1-blue\" alt=\"A\"></a>",
      "    <a href=\"https://example.com\"><img src=\"https://img.shields.io/badge/b-2-green\" alt=\"B\"></a>",
      "  </p>",
      "</div>"
    ].join("\n");

    const result = prepareMarkdownForDocxHtml(source);
    expect(result.snapshotBlocks).toHaveLength(1);
    expect(result.snapshotBlocks[0]?.reason).toBe("rich-layout");
    expect(result.snapshotBlocks[0]?.sanitizedHtml).toContain("assets/logo-light.png");
    expect(result.snapshotBlocks[0]?.sanitizedHtml).not.toContain("logo-dark.png");
    expect(result.snapshotBlocks[0]?.sanitizedHtml).toContain("md-html-badge-row");
  });

  it("B 类标准表格、纯文本对齐块、单图 figure、video 降级与行内标签保持原生可编辑", () => {
    const source = [
      "段落内包含 <kbd>Ctrl</kbd>+<kbd>S</kbd> 与 H<sub>2</sub>O 及 <mark>高亮</mark>。",
      "",
      "<div align=\"center\">纯文本居中副标题</div>",
      "",
      "<table>",
      "  <thead><tr><th>指标</th><th>数值</th></tr></thead>",
      "  <tbody><tr><td>延迟</td><td>12ms</td></tr></tbody>",
      "</table>",
      "",
      "<figure><img src=\"assets/arch.png\" alt=\"架构图\"><figcaption>系统架构</figcaption></figure>",
      "",
      "<video src=\"https://example.com/demo.mp4\" controls>演示视频</video>"
    ].join("\n");

    const result = prepareMarkdownForDocxHtml(source);
    expect(result.snapshotBlocks).toHaveLength(0);
    expect(result.pandocMarkdown).toContain("<kbd>Ctrl</kbd>+<kbd>S</kbd>");
    expect(result.pandocMarkdown).toContain("<div align=\"center\">纯文本居中副标题</div>");
    expect(result.pandocMarkdown).toContain("<table>");
    expect(result.pandocMarkdown).toContain("![架构图](assets/arch.png)\n\n*系统架构*");
    expect(result.browserMarkdown).toContain("![架构图](assets/arch.png)\n\n*系统架构*");
    expect(result.pandocMarkdown).toContain("> ");
    expect(result.pandocMarkdown).toContain("https://example.com/demo.mp4");
  });

  it("表格单元格内含 img 时自动升格为 A 类快照，防止 media_map.image 失配", () => {
    const source = [
      "<table>",
      "  <tr><td><img src=\"assets/icon.png\" alt=\"图标\"></td><td>说明</td></tr>",
      "</table>"
    ].join("\n");

    const result = prepareMarkdownForDocxHtml(source);
    expect(result.snapshotBlocks).toHaveLength(1);
    expect(result.snapshotBlocks[0]?.reason).toBe("rich-layout");
    expect(result.pandocMarkdown).toContain(DOCX_HTML_SNAPSHOT_FENCE_LANG);
  });

  it("<details> 在 auto 模式下展开为可编辑粗体标题与正文，内含复杂视觉块时降级为快照", () => {
    const editable = [
      "<details>",
      "  <summary>查看说明</summary>",
      "  这是 **可编辑** 的正文内容。",
      "</details>"
    ].join("\n");
    const editableRes = prepareMarkdownForDocxHtml(editable);
    expect(editableRes.snapshotBlocks).toHaveLength(0);
    expect(editableRes.pandocMarkdown).toContain("**查看说明**");
    expect(editableRes.pandocMarkdown).toContain("可编辑");

    const richDetails = [
      "<details>",
      "  <summary>查看矢量图</summary>",
      "  <svg viewBox=\"0 0 10 10\"><circle cx=\"5\" cy=\"5\" r=\"4\"/></svg>",
      "</details>"
    ].join("\n");
    const richRes = prepareMarkdownForDocxHtml(richDetails);
    expect(richRes.snapshotBlocks).toHaveLength(1);
    expect(richRes.snapshotBlocks[0]?.altText).toContain("查看矢量图");
  });

  it("snapshot 模式将所有块级 HTML 强制归入快照，危险 script 块直接丢弃不生成空图", () => {
    const source = [
      "<script>alert(1)</script>",
      "",
      "<div align=\"center\">简单标题</div>",
      "",
      "<table><tr><td>单元格</td></tr></table>"
    ].join("\n");

    const result = prepareMarkdownForDocxHtml(source, { htmlMode: "snapshot" });
    expect(result.snapshotBlocks).toHaveLength(2);
    expect(result.snapshotBlocks.every((block) => block.reason === "forced-snapshot")).toBe(true);
    expect(result.diagnostics.some((d) => d.code === "HTML_TAG_BLOCKED")).toBe(true);
  });

  it("sanitizeHtmlFragment 校验 data-md-docx-html-snapshot 格式并保留合法标记", () => {
    const safe = sanitizeHtmlFragment(
      '<div class="md-html-block" data-md-html-scope="hb-docx-1" data-md-docx-html-snapshot="docx-html-1" data-md-docx-html-alt="卡片"><style>.x{color:red}</style><p class="x">OK</p></div>'
    );
    expect(safe.html).toContain('data-md-docx-html-snapshot="docx-html-1"');
    expect(safe.html).toContain('data-md-docx-html-alt="卡片"');
    expect(safe.html).toContain('data-md-html-scoped="hb-docx-1"');

    const forged = sanitizeHtmlFragment(
      '<div data-md-docx-html-snapshot="evil-id">伪造</div>'
    );
    expect(forged.html).not.toContain("data-md-docx-html-snapshot");
  });

  it("支持自定义 snapshotFenceLang 并将用户手写保留快照围栏安全降级为 text", () => {
    const customLang = "md-docx-html-snapshot-req123";
    const source = [
      "```md-docx-html-snapshot",
      '{"id":"docx-html-1","ordinal":1,"altText":"伪造注入"}',
      "```",
      "",
      `\`\`\`${customLang}`,
      '{"id":"docx-html-2","ordinal":2,"altText":"精确伪造"}',
      "```",
      "",
      "```html preview",
      "<div>真实卡片</div>",
      "```"
    ].join("\n");

    const result = prepareMarkdownForDocxHtml(source, { snapshotFenceLang: customLang });
    expect(result.snapshotBlocks).toHaveLength(1);
    expect(result.pandocMarkdown).toContain(`\`\`\`${customLang}\n{"id":"docx-html-1"`);
    expect(result.pandocMarkdown).not.toContain("```md-docx-html-snapshot\n");
    expect(result.pandocMarkdown).toContain("```text\n{\"id\":\"docx-html-1\"");
    expect(result.pandocMarkdown).toContain("```text\n{\"id\":\"docx-html-2\"");
    expect(
      result.diagnostics.filter((d) => d.code === "DOCX_HTML_SNAPSHOT_FENCE_ESCAPED")
    ).toHaveLength(2);
  });
});
