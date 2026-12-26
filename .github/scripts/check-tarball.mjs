import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const [archive] = process.argv.slice(2);
if (!archive) {
  throw new Error("请指定待验证的 npm 压缩包路径");
}

const consumer = mkdtempSync(join(tmpdir(), "markdown-html-consumer-"));
try {
  writeFileSync(join(consumer, "package.json"), '{"private":true,"type":"module"}\n');
  execFileSync("pnpm", ["add", "--ignore-scripts", "markdown-it@^14.3.0", resolve(archive)], {
    cwd: consumer,
    stdio: "inherit"
  });
  execFileSync(process.execPath, ["--input-type=module", "-"], {
    cwd: consumer,
    stdio: ["pipe", "inherit", "inherit"],
    input: `
      import assert from "node:assert/strict";
      import { readFileSync } from "node:fs";
      import MarkdownIt from "markdown-it";
      import {
        cjkEmphasisPlugin,
        extractHtmlImageSourcesFromMarkdown,
        markdownItHtml,
        renderMarkdownWithHtml,
        stripHtmlToPlainText,
        summarizeHtmlDiagnostics
      } from "@tidaltolabs/markdown-html";
      import { compileScopedStyle } from "@tidaltolabs/markdown-html/css";
      import { stripGitHubColorSchemeFragment } from "@tidaltolabs/markdown-html/assets";
      import { DOCX_HTML_SNAPSHOT_FENCE_LANG, prepareMarkdownForDocxHtml } from "@tidaltolabs/markdown-html/docx";

      const md = new MarkdownIt({ html: true }).use(markdownItHtml);
      const source = [
        "\`\`\`html",
        "<script>alert(1)</script>",
        "\`\`\`",
        "",
        "\`\`\`html preview",
        "<style>.card { color: #1f5463; }</style>",
        "<div class=\\"card\\"><strong>卡片</strong></div>",
        "\`\`\`",
        "",
        "<img src=\\"assets/logo.png#gh-light-mode-only\\">"
      ].join("\\n");

      const rendered = renderMarkdownWithHtml(source, md);
      assert.ok(!rendered.html.includes("<script"));
      assert.ok(rendered.html.includes('data-md-html-scope="hb-1"'));
      assert.ok(rendered.html.includes('[data-paging-document],[data-id="write"]'));
      assert.equal(typeof cjkEmphasisPlugin, "function");
      const cjkRendered = renderMarkdownWithHtml("**建议关注优先级：**① 重点人群", md);
      assert.ok(cjkRendered.html.includes("<strong>建议关注优先级：</strong>① 重点人群"));
      const diagSummary = summarizeHtmlDiagnostics(rendered.diagnostics);
      assert.equal(typeof diagSummary.blockedTotal, "number");

      const cssResult = compileScopedStyle(".x { color: red; }", "hb-1");
      assert.ok(cssResult.css.includes(".md-html-block"));
      assert.equal(stripGitHubColorSchemeFragment("a.png#gh-light-mode-only"), "a.png");
      assert.deepEqual(extractHtmlImageSourcesFromMarkdown(source), ["assets/logo.png"]);
      assert.equal(stripHtmlToPlainText("<span>核心</span> &amp; 架构"), "核心 & 架构");
      const docxPrepared = prepareMarkdownForDocxHtml(source);
      assert.equal(docxPrepared.snapshotBlocks.length, 1);
      assert.ok(docxPrepared.pandocMarkdown.includes(DOCX_HTML_SNAPSHOT_FENCE_LANG));

      const stylesPath = new URL(import.meta.resolve("@tidaltolabs/markdown-html/styles.css"));
      const stylesCss = readFileSync(stylesPath, "utf8");
      assert.match(stylesCss, /md-html-badge-row/u);
      assert.ok(!stylesCss.replace(/\\/\\*[\\s\\S]*?\\*\\//gu, "").includes("!important"));
    `
  });
  console.log("已从 npm 压缩包验证 @tidaltolabs/markdown-html 四子路径导出、安全清洗、Scoped CSS 与基底样式表");
} finally {
  rmSync(consumer, { recursive: true, force: true });
}
