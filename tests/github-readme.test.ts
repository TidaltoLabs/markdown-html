import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import MarkdownIt from "markdown-it";
import { describe, expect, it } from "vitest";
import {
  markdownItHtml,
  renderMarkdownWithHtml,
  sanitizeHtmlFragment
} from "../src/index.js";

describe("GitHub README 高定制化顶部一级适配（C33 / C35）", () => {
  it("#gh-light-mode-only / #gh-dark-mode-only 双图与外层空 <a> 精准择一", () => {
    const raw = [
      '<div align="center">',
      '  <a href="logo-light.png#gh-light-mode-only"><img src="logo-light.png#gh-light-mode-only" alt="Logo" width="188"></a>',
      '  <a href="logo-dark.png#gh-dark-mode-only"><img src="logo-dark.png#gh-dark-mode-only" alt="Logo" width="188"></a>',
      "</div>"
    ].join("\n");

    const light = sanitizeHtmlFragment(raw, { policy: { colorScheme: "light" } });
    expect(light.html).toContain('src="logo-light.png"');
    expect(light.html).not.toContain("logo-dark.png");
    expect(light.html.match(/<a\b/gu)?.length).toBe(1);
    expect(light.html).not.toContain("md-html-badge-row");

    const dark = sanitizeHtmlFragment(raw, { policy: { colorScheme: "dark" } });
    expect(dark.html).toContain('src="logo-dark.png"');
    expect(dark.html).not.toContain("logo-light.png");
    expect(dark.html.match(/<a\b/gu)?.length).toBe(1);
  });

  it("<picture><source media='prefers-color-scheme'> 择一解析为单一 <img>", () => {
    const raw = [
      "<picture>",
      '  <source media="(prefers-color-scheme: dark)" srcset="banner-dark.png 1x, banner-dark@2x.png 2x">',
      '  <source media="(prefers-color-scheme: light)" srcset="banner-light.png">',
      '  <img alt="Banner" src="banner-light.png" width="600">',
      "</picture>"
    ].join("\n");

    const light = sanitizeHtmlFragment(raw, { policy: { colorScheme: "light" } });
    expect(light.html).toBe('<img alt="Banner" src="banner-light.png" width="600">');

    const dark = sanitizeHtmlFragment(raw, { policy: { colorScheme: "dark" } });
    expect(dark.html).toBe('<img alt="Banner" src="banner-dark.png" width="600">');
  });

  it("识别徽章行 .md-html-badge-row 并为子图打标 data-md-inline-media='badge'", () => {
    const raw = [
      '<p align="center">',
      '  <a href="https://example.com/ci"><img src="https://img.shields.io/badge/ci-pass-green" alt="CI"></a>',
      '  <a href="https://example.com/license"><img src="https://img.shields.io/badge/license-Apache-blue" alt="License"></a>',
      "</p>"
    ].join("\n");

    const result = sanitizeHtmlFragment(raw);
    expect(result.html).toContain('class="md-html-badge-row"');
    expect(result.html.match(/data-md-inline-media="badge"/gu)?.length).toBe(2);
  });

  it("<details> 支持 native 与 expand-all 双态，<video>/<audio> 降级为静态语义卡片", () => {
    const raw = [
      "<details><summary>展开</summary><p>内容</p></details>",
      '<video poster="poster.png" src="demo.mp4" controls></video>',
      '<audio src="clip.mp3"></audio>'
    ].join("\n");

    const nativeResult = sanitizeHtmlFragment(raw, { policy: { detailsMode: "native" } });
    expect(nativeResult.html).toContain("<details><summary>展开</summary>");
    expect(nativeResult.html).not.toContain("<details open=");

    const printResult = sanitizeHtmlFragment(raw, { policy: { detailsMode: "expand-all" } });
    expect(printResult.html).toContain('<details open="">');
    expect(printResult.html).toContain('class="md-html-media-fallback"');
    expect(printResult.html).toContain('src="poster.png"');
    expect(printResult.html).toContain('href="demo.mp4"');
    expect(printResult.html).toContain('data-media-kind="audio"');
    expect(printResult.html).not.toContain("<video");
    expect(printResult.html).not.toContain("<audio");
  });

  it("黄金验证：自包含 GitHub README 夹具（无双图重影、徽章流、双栏表、保留 Mermaid 围栏）", () => {
    const readmePath = resolve(import.meta.dirname, "./fixtures/github-hero-readme.md");
    const readme = readFileSync(readmePath, "utf8");
    const md = new MarkdownIt({ html: true, linkify: true }).use(markdownItHtml, {
      policy: {
        rawHtml: "safe",
        fencedHtml: "explicit",
        colorScheme: "light",
        detailsMode: "expand-all"
      }
    });

    const { html, diagnostics } = renderMarkdownWithHtml(readme, md, {
      policy: {
        rawHtml: "safe",
        fencedHtml: "explicit",
        colorScheme: "light",
        detailsMode: "expand-all"
      }
    });

    // 深色 Logo 与深色工作台截图被裁剪，仅保留浅色资产
    expect(html).toContain("brand/logo/transparent/logo-light-2048.png");
    expect(html).not.toContain("brand/logo/transparent/logo-dark-2048.png");
    expect(html).toContain("docs/assets/screenshots/workbench-light.png");
    expect(html).not.toContain("gh-dark-mode-only");

    // 顶部居中标题与加粗正常解析
    expect(html).toContain('<div align="center">');
    expect(html).toContain("<h1>墨呈 · MorphDoc</h1>");
    expect(html).toContain("<strong>一稿多式，即写即呈</strong>");

    // 双栏对比布局表保留 width="50%" 与 <sub>
    expect(html).toContain('width="50%"');
    expect(html).toContain("<sub>");

    // details 在打印模式下已展开
    expect(html).toContain('<details open="">');

    // README 中的 Mermaid 代码围栏保持原样代码块，未被误当 HTML
    expect(html).toContain('class="language-mermaid"');

    // 无 error 级别诊断
    expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  });
});
