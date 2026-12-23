# AGENTS.md

本文件规定 `@tidaltolabs/markdown-html` 独立 L0 子仓库的开发约定、核心约束与门禁要求。

## 1. 仓库定位

- **层级**：`TidaltoLabs/markdown-kit` 生态中的 **L0 基础库**（Node.js ≥ 22 与浏览器双端同构）。
- **零宿主耦合**：仅依赖纯 JS 包 `css-tree` 与 `parse5`（`markdown-it` 为可选 peer），不得引入任何业务宿主、DOM 环境变量、Playwright 或 Electron 依赖。
- **职责**：提供普通代码围栏保护、8 类 Markdown ↔ HTML 双向混合嵌套预处理、`parse5` AST 平衡清洗、6 层 CSS 级联顺序保真合并与 Scoped `<style>` 编译、GitHub README 顶部一级适配与纯文本标题提取。

## 2. 不可违背的核心约束

1. **普通围栏始终为源码**：```` ```html ````、`xml`、`jsx`、`vue`、`markdown` 与行内反引号绝不渲染为 HTML，仅显式渲染围栏（`html preview`/`html render`/`html-preview`/`html-render`/`{=html}`）在 `"explicit"` 模式下输出 `.md-html-block`。
2. **禁止 Shadow DOM**：为保证 Paged.js 与打印分页兼容，统一使用 `css-tree` AST 前缀重写实现 Scoped `<style>`，根选择器保持紧凑无多余空格格式 `:is(#write,[data-md-html-root],[data-paging-document],[data-id="write"])`。
3. **安全底线**：彻底阻断高危标签与子树、`on*` 事件属性、混淆协议、CSS 注释/Unicode 转义混淆、`</style>`/`<!--` 逃逸、畸形 Raw 选择器与恶意 `data:image/svg+xml`；SVG 上下文必须保留 `viewBox` 等原始驼峰属性名；`html-base.css` 严禁使用 `!important`。
4. **多请求隔离**：`markdownItHtml` 优先读取 `env` 中的策略、扩展、图片映射与围栏序号，确保缓存实例并发安全。

## 3. 语言与验证规范

- 所有文档、代码注释与提交说明统一使用 **简体中文**（标识符、命令、提交前缀除外）。
- 代码与样式修改后，提交前必须通过：
  - `pnpm run verify`（包含 `typecheck`、`test:coverage` 与 `build`）
  - 压缩包冒烟校验：`pnpm pack --out /tmp/markdown-html-smoke.tgz && node .github/scripts/check-tarball.mjs /tmp/markdown-html-smoke.tgz`
  - `git diff --check`
