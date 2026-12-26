/**
 * `@tidaltolabs/markdown-html` 核心类型契约定义。
 *
 * 所有配置选项均保持零宿主耦合与 Node/浏览器双端同构，
 * 供 `markdown-document`、`markdown-stream` 及独立宿主统一消费。
 */

/** 正文原生 HTML 处理模式 */
export type HtmlRawMode = "off" | "safe";

/** 代码围栏内 HTML 处理模式 */
export type HtmlFencedMode = "code" | "explicit" | "render-all";

/** 文档色彩模式（用于 GitHub `#gh-*-mode-only` 与 `<picture>` 深浅图择一裁剪） */
export type HtmlColorScheme = "light" | "dark";

/** `<details>` 折叠块渲染模式 */
export type HtmlDetailsMode = "native" | "expand-all";

/** HTML 渲染与安全清洗统一策略 */
export interface HtmlRenderPolicy {
  /** 正文原生 HTML 策略（默认 `"safe"`） */
  rawHtml: HtmlRawMode;
  /** 围栏 HTML 策略（默认 `"explicit"`：仅显式渲染围栏生效，普通 ```` ```html ```` 始终按代码高亮） */
  fencedHtml: HtmlFencedMode;
  /** 当前文档色彩模式（纸张预览与 PDF 默认 `"light"`） */
  colorScheme: HtmlColorScheme;
  /** `<details>` 折叠块渲染模式（连续预览 `"native"`，分页/PDF 推荐 `"expand-all"`） */
  detailsMode: HtmlDetailsMode;
  /** 是否允许显式渲染围栏内的 `<style>` 经 AST 前缀作用域化后保留 */
  allowScopedStyle: boolean;
  /** 是否启用安全块级容器内无空行/公共缩进剥离与 `markdown="1|block|span"` 混合解析 */
  allowMarkdownInHtml: boolean;
  /** 是否修复 CommonMark §6.2 下中文全角标点紧接圈码/数字/汉字导致的强调失效（默认 `true`） */
  fixCjkEmphasis: boolean;
  /** 允许的 HTML 节点最大嵌套深度（超出展平防 DoS） */
  maxNestingDepth: number;
  /** 单个 Scoped `<style>` 块最大字节数（UTF-8） */
  maxStyleBytes: number;
}

/** 可选局部策略覆写输入 */
export type PartialHtmlRenderPolicy = {
  [K in keyof HtmlRenderPolicy]?: HtmlRenderPolicy[K] | undefined;
};

/** 供下游扩展（KaTeX / Mermaid / ECharts / block-styler 等）追加的安全白名单扩展 */
export interface HtmlSanitizeExtension {
  /** 追加允许的 HTML/SVG 标签名（小写） */
  extraAllowedTags?: readonly string[] | undefined;
  /** 追加允许的标签属性（`"*"` 表示全局通用） */
  extraAllowedAttributes?: Readonly<Record<string, readonly string[]>> | undefined;
  /** 追加允许的 CSS 属性名（小写） */
  extraAllowedStyles?: readonly string[] | undefined;
}

/** 诊断级别 */
export type HtmlDiagnosticSeverity = "info" | "warning" | "error";

/** HTML/CSS 解析、清洗与语义合并过程中产生的可观测诊断项 */
export interface HtmlDiagnostic {
  /** 机器可读诊断码 */
  code: string;
  /** 严重级别 */
  severity: HtmlDiagnosticSeverity;
  /** 简体中文诊断描述 */
  message: string;
  /** 关联的 Scoped 围栏作用域 ID（如有） */
  scopeId?: string | undefined;
  /** 关联的 CSS 属性名（如有） */
  property?: string | undefined;
  /** 关联的 HTML 标签名（如有） */
  tag?: string | undefined;
}

/** HTML/CSS 安全清洗诊断脱敏汇总计数（不含任何敏感原文） */
export interface HtmlDiagnosticSummary {
  /** 诊断总条数（含 info / warning / error） */
  total: number;
  /** 被拦截的安全或越界项总数（仅统计 warning / error） */
  blockedTotal: number;
  /** 按安全类别拆分的拦截计数（五项之和严格等于 `blockedTotal`） */
  categories: {
    blockedTags: number;
    blockedEventAttrs: number;
    blockedUrls: number;
    blockedCss: number;
    otherBlocked: number;
  };
  /** 按诊断码聚合的完整计数（含 info 级别） */
  byCode: Record<string, number>;
}

/** 解析后的代码围栏元信息（与 `markdown-block-styler` 的 `info-parser` 规则同源） */
export interface ParsedHtmlFenceInfo {
  /** 规范化后的小写主语言标识 */
  lang: string;
  /** 去除首尾空白的完整 info 字符串 */
  info: string;
  /** 主语言之后的参数原文 */
  rawArgs: string;
  /** 解析出的 `key=val` 与布尔 flag 字典 */
  flags: Record<string, string | true>;
  /** 是否为显式声明渲染意图的 HTML 围栏（`html preview`/`html render`/`html-preview`/`html-render`/`{=html}`） */
  isExplicitHtmlRenderFence: boolean;
  /** 是否为普通 ```` ```html ```` 围栏（无显式渲染标志） */
  isPlainHtmlFence: boolean;
}

/** HTML 片段清洗与规范化选项 */
export interface SanitizeHtmlOptions {
  /** 渲染策略（缺省采用默认安全策略） */
  policy?: PartialHtmlRenderPolicy | undefined;
  /** 下游白名单扩展 */
  extension?: HtmlSanitizeExtension | undefined;
  /** 已校验的图片资源映射表（原始路径或去哈希路径 → 安全 data/http URL） */
  imageSourceMap?: ReadonlyMap<string, string> | undefined;
  /** 已占用的元素 `id` 集合（用于跨正文/锚点全篇去重） */
  existingIds?: Set<string> | undefined;
  /** 当前片段是否位于显式 HTML 渲染围栏内（决定是否允许 Scoped `<style>` 及跳过行内 Markdown 补全） */
  inExplicitHtmlBlock?: boolean | undefined;
  /** 显式 HTML 渲染围栏的作用域 ID（如 `"hb-1"`） */
  scopeId?: string | undefined;
  /** 可选：受控安全容器文本节点的行内 Markdown 渲染回调（不会在 pre/code/style/svg/textarea/a/.md-html-block 内触发） */
  renderInlineMarkdown?: ((text: string) => string) | undefined;
  /**
   * 可选：仅允许对源码字符区间完整落入这些 `[start, end)` 闭开区间（按 `html` 字符串索引）的
   * 文本节点触发 `renderInlineMarkdown`（例如仅限来自 `markdown-it` `html_block` token 的原生 HTML 文本）。
   * 未传时保持旧行为，供独立调用 `sanitizeHtmlFragment` 的场景兼容使用。
   */
  inlineMarkdownRanges?: ReadonlyArray<readonly [number, number]> | undefined;
  /** 可选：外部诊断收集数组 */
  diagnostics?: HtmlDiagnostic[] | undefined;
  /** 可选：用于 Scoped `<style>` 的自增计数工厂 */
  nextScopeId?: (() => string) | undefined;
}

/** HTML 清洗输出结果 */
export interface SanitizeHtmlResult {
  /** 经过 AST 规整与白名单清洗后的安全 HTML 字符串 */
  html: string;
  /** 全过程产生的诊断项列表 */
  diagnostics: HtmlDiagnostic[];
  /** 已占用的唯一 `id` 集合 */
  ids: Set<string>;
}

/** `markdownItHtml` 插件配置选项 */
export interface MarkdownItHtmlOptions {
  /** HTML 渲染策略 */
  policy?: PartialHtmlRenderPolicy | undefined;
  /** 下游白名单扩展 */
  extension?: HtmlSanitizeExtension | undefined;
  /** 图片资源映射表 */
  imageSourceMap?: ReadonlyMap<string, string> | undefined;
  /** 诊断输出回调（每个被接管的围栏触发） */
  onDiagnostics?: ((diagnostics: readonly HtmlDiagnostic[]) => void) | undefined;
}

/** `renderMarkdownWithHtml` 高层渲染结果 */
export interface RenderMarkdownWithHtmlResult {
  /** 预处理并安全清洗后的完整 HTML */
  html: string;
  /** 混合预处理阶段产出的中间 Markdown 源码（供调试与测试核验） */
  preprocessedMarkdown: string;
  /** 全流程诊断列表 */
  diagnostics: HtmlDiagnostic[];
}
