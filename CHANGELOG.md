# CHANGELOG

本文件记录 `@tidaltolabs/markdown-html` 的全部版本变更。

## [Unreleased]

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
