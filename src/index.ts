/**
 * `@tidaltolabs/markdown-html` 主入口导出。
 */
export type {
  HtmlRawMode,
  HtmlFencedMode,
  HtmlColorScheme,
  HtmlDetailsMode,
  HtmlRenderPolicy,
  PartialHtmlRenderPolicy,
  HtmlSanitizeExtension,
  HtmlDiagnosticSeverity,
  HtmlDiagnostic,
  HtmlDiagnosticSummary,
  ParsedHtmlFenceInfo,
  SanitizeHtmlOptions,
  SanitizeHtmlResult,
  MarkdownItHtmlOptions,
  RenderMarkdownWithHtmlResult
} from "./types.js";
export {
  DEFAULT_HTML_RENDER_POLICY,
  STRICT_PLAIN_HTML_POLICY,
  normalizeHtmlRenderPolicy
} from "./policy.js";
export {
  parseFenceOpen,
  isFenceClose,
  parseHtmlFenceInfo,
  shouldRenderHtmlFence,
  type CommonMarkFenceState
} from "./fence-scanner.js";
export { preprocessMixedHtmlMarkdown } from "./mixed-preprocessor.js";
export {
  sanitizeHtmlFragment,
  stripHtmlToPlainText,
  DEFAULT_ALLOWED_HTML_TAGS,
  DEFAULT_ALLOWED_SVG_TAGS,
  DROP_CONTENT_FORBIDDEN_TAGS,
  buildSanitizeAllowlist,
  isAllowedAttribute,
  isSafeLinkUrl,
  isSafeMediaUrl,
  isSafeSvgHref,
  type CompiledSanitizeAllowlist
} from "./sanitizer/index.js";
export {
  extractHtmlImageSourcesFromMarkdown,
  extractHtmlImageSources,
  rewriteHtmlImageSources,
  type ExtractHtmlImageSourcesOptions,
  type ExtractHtmlImageSourcesFromMarkdownOptions
} from "./assets/index.js";
export {
  cjkEmphasisPlugin,
  markdownItCjkEmphasis,
  isCjkEmphasisPunctuation,
  type CjkEmphasisPluginOptions
} from "./cjk-emphasis.js";
export { summarizeHtmlDiagnostics } from "./diagnostics.js";
export { markdownItHtml, renderMarkdownWithHtml } from "./plugin.js";
export {
  DOCX_HTML_SNAPSHOT_FENCE_LANG,
  prepareMarkdownForDocxHtml,
  type DocxHtmlMode,
  type DocxHtmlSnapshotReason,
  type DocxHtmlSnapshotBlock,
  type PrepareMarkdownForDocxHtmlOptions,
  type PreparedDocxHtmlMarkdown
} from "./docx/index.js";
