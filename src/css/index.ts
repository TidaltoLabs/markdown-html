/**
 * `@tidaltolabs/markdown-html/css` 子路径导出入口。
 */
export {
  SAFE_CSS_PROPERTIES,
  isAllowedCssProperty,
  validateCssDeclaration,
  type CssDeclarationValidationResult
} from "./allowlist.js";
export {
  parseAndSanitizeInlineDeclarations,
  serializeCssDeclarations,
  sanitizeInlineStyle,
  mergeInlineStyleWithDefaults,
  type OrderedCssDeclaration,
  type SanitizeInlineStyleOptions
} from "./inline-style.js";
export {
  buildScopePrefix,
  compileScopedStyle,
  type CompileScopedStyleOptions,
  type CompileScopedStyleResult
} from "./scoped-style.js";
