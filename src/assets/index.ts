/**
 * `@tidaltolabs/markdown-html/assets` 子路径导出入口。
 */
export {
  detectGitHubColorSchemeFragment,
  stripGitHubColorSchemeFragment,
  matchesColorScheme,
  parsePictureMediaScheme,
  parseFirstSrcsetUrl
} from "./color-scheme.js";
export {
  extractHtmlImageSources,
  extractHtmlImageSourcesFromMarkdown,
  resolvePictureWinningSrc,
  rewriteHtmlImageSources,
  type ExtractHtmlImageSourcesOptions,
  type ExtractHtmlImageSourcesFromMarkdownOptions
} from "./image-assets.js";
