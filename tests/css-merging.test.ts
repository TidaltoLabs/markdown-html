import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildScopePrefix,
  compileScopedStyle,
  mergeInlineStyleWithDefaults,
  sanitizeInlineStyle
} from "../src/css/index.js";
import { sanitizeHtmlFragment } from "../src/index.js";

describe("6 层语义级联、CSS 合并与 Scoped style 编译（C32）", () => {
  it("同名精确属性 Last-Valid-Wins，且后声明非法时保留前一条合法值", () => {
    const dup = sanitizeInlineStyle("color: red; color: #1f5463;");
    expect(dup).toBe("color: #1f5463");

    const diagnostics: Array<{ code: string; property?: string | undefined }> = [];
    const fallback = sanitizeInlineStyle(
      "background: #f3efe7; background: url(https://evil.example/a.png);",
      { diagnostics }
    );
    expect(fallback).toBe("background: #f3efe7");
    expect(diagnostics.some((d) => d.code === "CSS_URL_BLOCKED")).toBe(true);
  });

  it("严格保留简写与长写声明的相对先后顺序（绝不乱序重排）", () => {
    const longThenShort = sanitizeInlineStyle("padding-left: 20px; padding: 10px;");
    expect(longThenShort).toBe("padding-left: 20px; padding: 10px");

    const shortThenLong = sanitizeInlineStyle("padding: 10px; padding-left: 20px;");
    expect(shortThenLong).toBe("padding: 10px; padding-left: 20px");
  });

  it("统一剥离 !important 并产出可读诊断", () => {
    const diagnostics: Array<{ code: string; property?: string | undefined }> = [];
    const cleaned = sanitizeInlineStyle("color: #111 !important; width: 100% !important;", {
      diagnostics
    });
    expect(cleaned).toBe("color: #111; width: 100%");
    expect(diagnostics.filter((d) => d.code === "CSS_IMPORTANT_STRIPPED").length).toBe(2);
  });

  it("mergeInlineStyleWithDefaults 确保用户显式 style 永远胜出", () => {
    const merged = mergeInlineStyleWithDefaults(
      { "text-align": "center", color: "#333" },
      "text-align: left"
    );
    expect(merged).toBe("color: #333; text-align: left");
  });

  it("表格单元格对齐遵循 style > align > data-align 优先级", () => {
    const styleWins = sanitizeHtmlFragment(
      '<table><tr><td align="center" data-align="right" style="text-align: left">A</td></tr></table>'
    );
    expect(styleWins.html).toContain('style="text-align: left"');
    expect(styleWins.html).not.toContain("data-align=");

    const alignWins = sanitizeHtmlFragment(
      '<table><tr><td align="center" data-align="right">B</td></tr></table>'
    );
    expect(alignWins.html).toContain('align="center"');
    expect(alignWins.html).not.toContain("data-align=");

    const dataAlignKept = sanitizeHtmlFragment(
      '<table><tr><td data-align="right">C</td></tr></table>'
    );
    expect(dataAlignKept.html).toContain('data-align="right"');
  });

  it("Scoped <style> 重写选择器前缀、替换 html/body/:root 并递归处理 @media", () => {
    const css = [
      ":root { color: #1f5463; }",
      "body.dark .card { background: linear-gradient(135deg, #111, #333); }",
      ".card p { padding: 8px !important; }",
      "@media print { .card { break-inside: avoid; } }",
      "@import url('https://evil.example/a.css');",
      "@font-face { font-family: X; src: url('https://evil.example/f.woff2'); }",
      ".bad { position: fixed; z-index: 9999; background-image: url('x.png'); }"
    ].join("\n");

    const compiled = compileScopedStyle(css, "hb-1");
    const prefix = buildScopePrefix("hb-1");
    expect(prefix).toBe(':is(#write,[data-md-html-root],[data-paging-document],[data-id="write"]) .md-html-block[data-md-html-scope="hb-1"]');
    expect(compiled.css).toContain(`${prefix} { color: #1f5463; }`);
    expect(compiled.css).toContain(`${prefix}.dark .card { background: linear-gradient(135deg,#111,#333); }`);
    expect(compiled.css).toContain(`${prefix} .card p { padding: 8px; }`);
    expect(compiled.css).toContain(`@media print { ${prefix} .card { break-inside: avoid; } }`);
    expect(compiled.css).not.toContain("@import");
    expect(compiled.css).not.toContain("@font-face");
    expect(compiled.css).not.toContain("position: fixed");
    expect(compiled.css).not.toContain("z-index");
    expect(compiled.css).not.toContain("url(");
    expect(compiled.diagnostics.some((d) => d.code === "CSS_ATRULE_BLOCKED")).toBe(true);
    expect(compiled.diagnostics.some((d) => d.code === "CSS_POSITION_BLOCKED")).toBe(true);
    expect(compiled.diagnostics.some((d) => d.code === "CSS_ZINDEX_BLOCKED")).toBe(true);
    expect(compiled.diagnostics.some((d) => d.code === "CSS_URL_BLOCKED")).toBe(true);

    // 严格幂等性：再次编译已带前缀的选择器后输出完全一致，绝不重复叠加前缀
    const recompiled = compileScopedStyle(compiled.css, "hb-1");
    expect(recompiled.css).toBe(compiled.css);

    // 复合根选择器归一化（html body / html > body / :root body）与拒绝畸形 Raw 选择器
    const compound = compileScopedStyle(
      [
        "html body .card { color: #111; }",
        "html > body .sub { color: #222; }",
        ":root body .tip { color: #333; }",
        "123@@@invalid { color: red; }"
      ].join("\n"),
      "hb-9"
    );
    const p9 = buildScopePrefix("hb-9");
    expect(compound.css).toContain(`${p9} .card { color: #111; }`);
    expect(compound.css).toContain(`${p9} .sub { color: #222; }`);
    expect(compound.css).toContain(`${p9} .tip { color: #333; }`);
    expect(compound.css).not.toMatch(/(?:^|\s)html(?:\s|>)/u);
    expect(compound.css).not.toMatch(/(?:^|\s)body(?:\s|>)/u);
    expect(compound.css).not.toContain("123@@@invalid");
  });

  it("正文顶层 <style> 始终移除，显式围栏内超限 <style> 被拒绝", () => {
    const topLevel = sanitizeHtmlFragment("<style>.a { color: red; }</style><p>正文</p>");
    expect(topLevel.html).toBe("<p>正文</p>");
    expect(topLevel.diagnostics.some((d) => d.code === "HTML_STYLE_TAG_BLOCKED")).toBe(true);

    const oversized = compileScopedStyle(`.a { color: red; } ${"/*x*/".repeat(200)}`, "hb-2", {
      maxStyleBytes: 128
    });
    expect(oversized.css).toBe("");
    expect(oversized.diagnostics.some((d) => d.code === "CSS_STYLE_TOO_LARGE")).toBe(true);
  });

  it("基底样式表限定文档作用域、无 !important 且涵盖 data-align / text-indent:0 / 裸 <a> 收敛 / 防穿透与表格断词", () => {
    const css = readFileSync(resolve(import.meta.dirname, "../src/styles/html-base.css"), "utf8");
    const cssWithoutComments = css.replace(/\/\*[\s\S]*?\*\//gu, "");
    expect(cssWithoutComments).not.toContain("!important");
    expect(css).toContain(':is(#write, [data-md-html-root], [data-paging-document], [data-id="write"]) [data-align="right"]');
    expect(css).toContain("text-indent: 0;");
    expect(css).toContain("a:not([href])");
    expect(css).toContain(".md-html-block :is(strong, b, em, i, p, h1, h2, h3, h4, h5, h6, small, sub, sup)");
    expect(css).toContain(":is(th, td) code");
    expect(css).toContain("overflow-wrap: anywhere;");
    // Paged.js 仅识别 break-inside: avoid，不识别 avoid-page
    expect(css).not.toContain("avoid-page");
    expect(css).toContain("break-inside: avoid;");
    expect(css).toContain("page-break-inside: avoid;");
    expect(css).toContain("details > summary");
    expect(css).toContain("break-after: avoid;");
    // 确保 [data-align] 定义在 [align] 之前以维持级联优先级
    expect(css.indexOf('[data-align="right"]')).toBeLessThan(css.indexOf('[align="right"]'));
  });
});
