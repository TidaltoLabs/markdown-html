# @tidaltolabs/markdown-html

面向 Markdown 与 GitHub README 的安全 HTML 解析、混合嵌套规整、CSS 语义合并与 Scoped 样式引擎（Node.js ≥ 22 与浏览器双端同构）。

## 核心特性

- **围栏严格隔离**：普通 ```` ```html ````、`xml`、`jsx`、`vue`、`markdown` 等代码围栏与行内反引号 100% 保持源代码高亮；仅显式声明渲染意图的围栏（`html preview`、`html render`、`html-preview`、`html-render`、`{=html}`）在默认 `"explicit"` 模式下渲染为 `.md-html-block`。
- **CJK 强调定界符修复**：内置 O(n) 线性复杂度、零 `\u200B` 污染的 `cjkEmphasisPlugin`（默认开启，可经 `fixCjkEmphasis: false` 关闭），修复中文全角标点紧接圈码/数字/汉字时 `**...**` 与 `*...*` 失效，并严格豁免围栏代码、行内反引号、显式 HTML 块、HTML 标签属性、数学公式与裸 URL。
- **8 类 Markdown ↔ HTML 双向混合嵌套**：安全容器内支持带/无空行混排、美化缩进剥离（含容器内 4+ 空格代码围栏正常闭合）、`markdown="1|block|span"`、不透明标签（`<pre>`/`<code>`/`<style>`/`<svg>`/`<textarea>`）豁免与 HTML5 嵌套修复。
- **AST 级 CSS 安全校验与 Scoped `<style>` 编译**：基于 `css-tree` 实现声明顺序保真、Last-Valid-Wins、`!important` 剥离与无 Shadow DOM 作用域前缀重写（兼容 Paged.js 第 2..N 页属性选择器）。
- **深度安全防御与脱敏诊断**：阻断高危标签及子树、`on*` 事件属性、命名/数字实体混淆协议、CSS 注释与 Unicode 转义混淆、`</style>`/`<!--` 逃逸、畸形 Raw 选择器、恶意内联 SVG 与 `data:image/svg+xml` 载荷；全部拦截诊断均不回显敏感原文，并提供 `summarizeHtmlDiagnostics` 脱敏计数汇总。
- **GitHub README 一级适配**：支持 `#gh-light-mode-only` / `#gh-dark-mode-only` 与 `<picture>` 择一裁剪、`.md-html-badge-row` 徽章行识别、表现属性归一化、`<details>` 原生/打印双态切换与 `<video>`/`<audio>` 静态降级卡片。
- **零重依赖纯 JS 同构**：仅依赖 `css-tree` 与 `parse5`（`markdown-it` 为可选 peer）。

## 安装

```bash
pnpm add @tidaltolabs/markdown-html
```

## 子路径导出

| 子路径 | 用途 |
| --- | --- |
| `@tidaltolabs/markdown-html` | 主入口：`markdownItHtml`、`renderMarkdownWithHtml`、`sanitizeHtmlFragment`、`preprocessMixedHtmlMarkdown`、`extractHtmlImageSourcesFromMarkdown`、`stripHtmlToPlainText` 等 |
| `@tidaltolabs/markdown-html/css` | CSS 工具：`sanitizeInlineStyle`、`mergeInlineStyleWithDefaults`、`compileScopedStyle`、`buildScopePrefix`、`validateCssDeclaration` |
| `@tidaltolabs/markdown-html/assets` | 资产工具：`extractHtmlImageSources`、`extractHtmlImageSourcesFromMarkdown`、`rewriteHtmlImageSources`、GitHub 深浅哈希解析 |
| `@tidaltolabs/markdown-html/styles.css` | 文档作用域安全基底样式表（无 `!important`，兼容 `#write` 与 Paged.js 第 2..N 页） |

## 快速使用

```ts
import MarkdownIt from "markdown-it";
import { markdownItHtml, renderMarkdownWithHtml } from "@tidaltolabs/markdown-html";
import "@tidaltolabs/markdown-html/styles.css";

const md = new MarkdownIt({ html: true, linkify: true }).use(markdownItHtml);

const { html, diagnostics } = renderMarkdownWithHtml(source, md, {
  policy: {
    rawHtml: "safe",
    fencedHtml: "explicit",
    colorScheme: "light",
    detailsMode: "native"
  }
});
```

## 本地开发与验证

```bash
pnpm install
pnpm run verify
```

## 许可证

[Apache-2.0](./LICENSE) · 第三方依赖声明见 [NOTICE](./NOTICE)。
