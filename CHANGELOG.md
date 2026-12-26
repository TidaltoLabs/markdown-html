# CHANGELOG

本文件记录 `@tidaltolabs/markdown-html` 的全部版本变更。

## [Unreleased]

## [0.9.2] - 2026-12-26

### 修复
- 新增 `html_block` 源码偏移区间追踪（`renderMarkdownTrackingHtmlBlocks`）与可选 `inlineMarkdownRanges` + `parse5` `sourceCodeLocationInfo` 校验，确保 `renderMarkdownWithHtml` 仅对原生 `html_block` 文本节点补全行内 Markdown，彻底杜绝 `markdown-it` 已解析段落中的反斜杠转义（`\*\*`、`\*`、`\[...](...)`、`\``）及 `breaks: true` 下多行 `$$` 公式被二次加粗或产生重复 `<br><br>`。
- 零 HTML 私有属性注入，天然免疫伪造内部标记属性；独立调用 `sanitizeHtmlFragment(html, { renderInlineMarkdown })` 保持完全向后兼容。
- 移除原生 `html_block` 文本回填中的 `rendered.includes("<")` 限制，使 `<div>\*\*块内转义\*\*</div>` 正确反转义为字面量 `<div>**块内转义**</div>`；新增 `renderInlinePreservingEdgeNewlines` 避免 `breaks: true` 下原生容器首尾格式化换行产生多余 `<br>`。
- 补齐 `breaks: true/false` 双模式转义、多行公式、合法混合容器、伪造属性与 `md.render` 外层包装偏移平移回归单测（8 文件 / 57 条全绿）。

## [0.9.1] - 2026-12-26

### 新增

- 新增 CommonMark §6.2 CJK 强调定界符修复插件 `cjkEmphasisPlugin`（别名 `markdownItCjkEmphasis`）、`isCjkEmphasisPunctuation` 与策略开关 `HtmlRenderPolicy.fixCjkEmphasis`（默认 `true`）：零 `\u200B` 污染、严格 O(n) 线性复杂度（按 `StateInline` 缓存 `$` / `<` 探测与扫描区间），修复中文全角标点紧接圈码/数字/CJK 汉字/括号导致 `**...**` 与 `*...*` 失效的问题；严格豁免围栏代码、行内反引号、显式 `html preview`、HTML 标签属性、数学公式 `$...$` / `$$...$$` 与裸 URL。
- 新增 `summarizeHtmlDiagnostics` 诊断脱敏汇总器及 `HtmlDiagnosticSummary` 类型，输出 `total`、`blockedTotal`、五大安全分类计数（`blockedTags`、`blockedEventAttrs`、`blockedUrls`、`blockedCss`、`otherBlocked`）与 `byCode`。

### 安全与修复

- 脱敏全链路安全拦截诊断文案（`CSS_PROPERTY_BLOCKED` 自定义属性统一为 `--*`、`HTML_EVENT_ATTR_BLOCKED`、`HTML_DUPLICATE_ID_DEDUPED`、CSS 函数/值/位置/`z-index`/`background-image` 及 `@规则` 不再回显敏感原文）；新增拦截危险 CSS 函数 `-moz-element`、`image`、`-webkit-cross-fade`。
- 修复 `src/styles/html-base.css` 中 `@media print` 规则（零 `!important`）：`break-inside: avoid-page` 修正为 Paged.js 识别的 `break-inside: avoid; page-break-inside: avoid;`，补充 `details { page-break-inside: auto; }`，并将 `details > summary` 的 `break-after: avoid; page-break-after: avoid;` 拆写为 4 条独立选择器以兼容 `pagedjs@0.4.3` 的 `processBreaks` 逗号拆分逻辑。
- 新增 `tests/cjk-emphasis.test.ts`（含 100KB O(n) 性能基准）并扩充 HTML 卡片白名单、嵌套 `<details>` 展开与金丝雀脱敏诊断单测（8 文件 / 56 测试全绿）。

## [0.9.0] - 2026-12-23

### 新增

- 新增 `./docx` 子路径入口（`DOCX_HTML_SNAPSHOT_FENCE_LANG`、`prepareMarkdownForDocxHtml` 与相关类型），提供面向 DOCX 引擎的零 DOM 依赖分层混合 HTML 路由（`"auto" | "snapshot" | "raw-text"`），实现 A/B/C 三类确定性分类、双路严格对齐占位（`docx-html-N`）、单图 `<figure>` 归一化、`<video>`/`<audio>` 降级、`<details>` 展开与含 `<img>` 表格自动升格。
- `prepareMarkdownForDocxHtml` 新增可选 `snapshotFenceLang`，遇到用户原文中的保留快照围栏语言自动降级改写为 `text` 并写入诊断 `DOCX_HTML_SNAPSHOT_FENCE_ESCAPED`，彻底防御伪造快照围栏注入。
- `src/sanitizer/allowlist.ts` 与 `tree-normalize.ts` 新增并严格校验 `data-md-docx-html-snapshot`（仅匹配 `/^docx-html-\d+$/u`）与 `data-md-docx-html-alt`。
- 徽章行样式（`styles.css`）新增 `max-height: 36px;` 防异常占位图撑爆布局。

### 修复

- 修复 `extractHtmlImageSourcesFromMarkdown` 粗暴跳过全部 `^(?: {4}|\t)` 缩进行导致 `<table>` / `<picture>` / `<details>` 内 4+ 空格美化缩进图片漏提取的缺陷，改为严格遵循 CommonMark 的 `htmlBlockDepth` + 空行缩进代码块状态追踪。
- 新增 `tests/docx-routing.test.ts` 与多行缩进 HTML 图片提取门禁单测（7 文件 / 50 测试全绿）。

## [0.8.2] - 2026-12-23

### 新增

- 初始化 `@tidaltolabs/markdown-html` 独立 L0 同构包，对齐 `TidaltoLabs/markdown-kit` 锁步基线版本 `0.8.2`。
- 导出 `.`、`./css`、`./assets` 与 `./styles.css` 四个子路径，仅依赖纯 JS 包 `css-tree` 与 `parse5`（`markdown-it` 为可选 peer）。
- 实现 CommonMark 围栏保护扫描器，普通 ```` ```html ````/`xml`/`jsx`/`vue`/`markdown` 保持源代码高亮，显式渲染围栏渲染为 `.md-html-block`。
- 实现 8 类 Markdown ↔ HTML 双向混合嵌套预处理器（含美化缩进剥离、容器内 4+ 空格代码围栏闭合修复、`<details><summary>` 缩进识别与 `markdown="1|block|span"`）。
- 实现基于 `css-tree` AST 的顺序保真 CSS 清洗、Last-Valid-Wins、6 层语义级联协同与无 Shadow DOM Scoped `<style>` 编译（兼容 Paged.js 第 2..N 页属性选择器）。
- 实现 GitHub README 顶部一级适配（`#gh-*-mode-only` 与 `<picture>` 择一裁剪、`.md-html-badge-row` 徽章行识别、`<details>` 原生/展开双态、`<video>`/`<audio>` 静态降级卡片）。
- 新增 `extractHtmlImageSourcesFromMarkdown` 与 `stripHtmlToPlainText`，并支持通过 `env` 实现缓存 `MarkdownIt` 实例的多请求并发隔离。

### 安全与修复

- 隔离 `renderInlineMarkdown` 执行环境，避免 `@mdit/plugin-footnote` 等插件重复输出脚注区块。
- 阻断 CSS 注释分割（`u/*x*/rl()`）、Unicode 转义（`u\72l()`、`background-image` 转义）、`data:` 协议、`</style>`/`<!--` 逃逸与畸形 Raw 选择器。
- 加固命名实体混淆协议拦截（`&colon;`/`&tab;`/`&newline;`/`&sol;`）与 `data:image/svg+xml` 多层清洗（阻断 `DOCTYPE`/`ENTITY`/`@import`/`url()`/`animateMotion`/递归 SVG）。
- SVG 上下文保留 `viewBox` 等原始驼峰属性名；协议相对外链 `//example.com` 强制补全 `rel="noopener noreferrer"`；`stripHtmlToPlainText` 跳过全部高危标签与 `style` 内部文本。
- 配置 GitHub Actions 三平台 `CI` 与基于 npm Trusted Publishing (OIDC) 的 `Release` 发布流水线。
