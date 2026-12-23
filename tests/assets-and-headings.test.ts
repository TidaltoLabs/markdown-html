import { describe, expect, it } from "vitest";
import {
  detectGitHubColorSchemeFragment,
  extractHtmlImageSources,
  extractHtmlImageSourcesFromMarkdown,
  matchesColorScheme,
  parseFirstSrcsetUrl,
  parsePictureMediaScheme,
  rewriteHtmlImageSources,
  stripGitHubColorSchemeFragment
} from "../src/assets/index.js";
import { sanitizeHtmlFragment, stripHtmlToPlainText } from "../src/index.js";

describe("资产抽取回写、标题纯文本剥离与扩展白名单", () => {
  it("正确识别并剥离 GitHub 深浅模式哈希及解析 srcset / media 查询", () => {
    expect(detectGitHubColorSchemeFragment("a/b.png#gh-light-mode-only")).toBe("light");
    expect(detectGitHubColorSchemeFragment("a/b.png#gh-dark-mode-only")).toBe("dark");
    expect(detectGitHubColorSchemeFragment("a/b.png")).toBeNull();
    expect(stripGitHubColorSchemeFragment("a/b.png#gh-light-mode-only")).toBe("a/b.png");
    expect(matchesColorScheme("a.png#gh-dark-mode-only", "light")).toBe(false);
    expect(matchesColorScheme("a.png#gh-dark-mode-only", "dark")).toBe(true);
    expect(parsePictureMediaScheme("(prefers-color-scheme: dark)")).toBe("dark");
    expect(parsePictureMediaScheme("(min-width: 800px)")).toBeNull();
    expect(parseFirstSrcsetUrl("img-1x.png 1x, img-2x.png 2x")).toBe("img-1x.png");
  });

  it("extractHtmlImageSources 跳过被裁剪分支并支持 rewriteHtmlImageSources 回写", () => {
    const html = [
      '<img src="logo-light.png#gh-light-mode-only" alt="L">',
      '<img src="logo-dark.png#gh-dark-mode-only" alt="D">',
      '<picture><source media="(prefers-color-scheme: dark)" srcset="pic-dark.png 2x"><img src="pic-light.png"></picture>',
      '<video poster="cover.png" src="demo.mp4"></video>'
    ].join("");

    expect(extractHtmlImageSources(html, { colorScheme: "light" })).toEqual([
      "logo-light.png",
      "pic-light.png",
      "cover.png"
    ]);
    expect(extractHtmlImageSources(html, { colorScheme: "dark" })).toEqual([
      "logo-dark.png",
      "pic-dark.png",
      "cover.png"
    ]);

    const rewritten = rewriteHtmlImageSources(
      html,
      new Map([
        ["logo-light.png", "data:image/png;base64,AAA"],
        ["pic-dark.png", "data:image/png;base64,BBB"],
        ["cover.png", "data:image/png;base64,CCC"]
      ])
    );
    expect(rewritten).toContain('src="data:image/png;base64,AAA"');
    expect(rewritten).toContain('srcset="data:image/png;base64,BBB"');
    expect(rewritten).toContain('poster="data:image/png;base64,CCC"');
  });

  it("extractHtmlImageSourcesFromMarkdown 严格跳过纯代码围栏/行内反引号/缩进代码块并提取安全 HTML 图片", () => {
    const md = [
      "行内示例：`<img src=\"http://127.0.0.1/inline-trap.png\">` 与 ``a `<img src=\"evil.png\">` b``",
      "",
      "```html",
      '<img src="http://127.0.0.1/fence-trap.png">',
      "```",
      "",
      "    <img src=\"http://127.0.0.1/indented-trap.png\">",
      "",
      '<div align="center">',
      '    <img src="assets/indented-real.png#gh-light-mode-only">',
      '    <img src="assets/indented-dark.png#gh-dark-mode-only">',
      "</div>",
      "",
      "```html preview",
      '<img src="assets/preview-card.png">',
      "```"
    ].join("\n");

    expect(extractHtmlImageSourcesFromMarkdown(md, { colorScheme: "light" })).toEqual([
      "assets/indented-real.png",
      "assets/preview-card.png"
    ]);
    expect(extractHtmlImageSourcesFromMarkdown(md, { colorScheme: "dark" })).toEqual([
      "assets/indented-dark.png",
      "assets/preview-card.png"
    ]);
  });

  it("extractHtmlImageSourcesFromMarkdown 完整提取 table/picture/details 内 4+ 空格与 Tab 缩进图片", () => {
    const md = [
      "    <img src=\"assets/real-indented-code.png\">",
      "",
      "<table>",
      "  <tr>",
      "    <td><img src=\"assets/table-4sp-a.png\" alt=\"A\"></td>",
      "      <td><img src=\"assets/table-6sp-b.png\" alt=\"B\"></td>",
      "\t\t<td><img src=\"assets/table-tab-c.png\" alt=\"C\"></td>",
      "  </tr>",
      "</table>",
      "",
      "<picture>",
      "    <source media=\"(prefers-color-scheme: light)\" srcset=\"assets/pic-light.png 1x\">",
      "    <source media=\"(prefers-color-scheme: dark)\" srcset=\"assets/pic-dark.png 1x\">",
      "    <img src=\"assets/pic-fallback.png\" alt=\"Fallback\">",
      "</picture>",
      "",
      "<details>",
      "  <summary>嵌套表格</summary>",
      "  <table>",
      "    <tr>",
      "        <td><img src=\"assets/nested-8sp.png\" alt=\"N\"></td>",
      "    </tr>",
      "  </table>",
      "</details>",
      "",
      "    <img src=\"assets/after-blank-indented-code.png\">"
    ].join("\n");

    const light = extractHtmlImageSourcesFromMarkdown(md, { colorScheme: "light" });
    expect(light).toEqual([
      "assets/table-4sp-a.png",
      "assets/table-6sp-b.png",
      "assets/table-tab-c.png",
      "assets/pic-light.png",
      "assets/nested-8sp.png"
    ]);
    expect(light).not.toContain("assets/real-indented-code.png");
    expect(light).not.toContain("assets/after-blank-indented-code.png");
    expect(light).not.toContain("assets/pic-dark.png");
  });

  it("stripHtmlToPlainText 干净剥离标题内联 HTML 并解码实体", () => {
    expect(
      stripHtmlToPlainText('<span style="color:#c0392b">核心</span> &amp; 架构 <sub>v2</sub>')
    ).toBe("核心 & 架构 v2");
    expect(stripHtmlToPlainText("普通纯文本")).toBe("普通纯文本");
    expect(stripHtmlToPlainText("")).toBe("");
    expect(stripHtmlToPlainText("第一行<br>第二行")).toBe("第一行 第二行");
    // 跳过全部高危标签与 style 内部文本，避免泄漏至大纲或封面标题
    expect(
      stripHtmlToPlainText(
        '标题<iframe>隐蔽文字</iframe><noscript>降级文字</noscript><template>模板</template><style>.a{color:red}</style>正文'
      )
    ).toBe("标题正文");
  });

  it("支持全篇 id 唯一去重与下游扩展白名单（同时禁止扩展放行 on*）", () => {
    const existingIds = new Set(["intro"]);
    const result = sanitizeHtmlFragment(
      '<h2 id="intro">简介</h2><h2 id="intro">再简介</h2><custom-badge data-kind="ok" onclick="alert(1)">标签</custom-badge>',
      {
        existingIds,
        extension: {
          extraAllowedTags: ["custom-badge", "script"],
          extraAllowedAttributes: {
            "custom-badge": ["data-kind", "onclick"]
          }
        }
      }
    );
    expect(result.html).toContain('id="intro-2"');
    expect(result.html).toContain('id="intro-3"');
    expect(result.html).toContain('<custom-badge data-kind="ok">标签</custom-badge>');
    expect(result.html).not.toContain("onclick");
    expect(result.diagnostics.some((d) => d.code === "HTML_DUPLICATE_ID_DEDUPED")).toBe(true);
  });
});
