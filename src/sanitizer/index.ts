/**
 * HTML 安全清洗与语义规整统一入口。
 */
import * as parse5 from "parse5";
import { normalizeHtmlRenderPolicy } from "../policy.js";
import type { HtmlDiagnostic, SanitizeHtmlOptions, SanitizeHtmlResult } from "../types.js";
import { buildSanitizeAllowlist } from "./allowlist.js";
import { createFragmentFromNodes, normalizeChildNodes } from "./tree-normalize.js";

/**
 * 对 HTML 片段执行确定性标签平衡闭合、白名单安全清洗、CSS 合并/Scoped 编译与语义规整。
 *
 * @param html 待清洗的原始 HTML 片段
 * @param options 策略、扩展白名单、图片映射与诊断选项
 * @returns 清洗后的安全 HTML 字符串、诊断列表与已占用的 `id` 集合
 */
export function sanitizeHtmlFragment(
  html: string,
  options: SanitizeHtmlOptions = {}
): SanitizeHtmlResult {
  const diagnostics: HtmlDiagnostic[] = options.diagnostics ?? [];
  const ids = options.existingIds ?? new Set<string>();
  if (!html) {
    return { html: "", diagnostics, ids };
  }

  const policy = normalizeHtmlRenderPolicy(options.policy);
  const allowlist = buildSanitizeAllowlist(options.extension);
  let autoScopeSeq = 0;
  const nextScopeId =
    options.nextScopeId ??
    (() => {
      autoScopeSeq += 1;
      return `hb-${autoScopeSeq}`;
    });

  const needSourceLocations = Boolean(
    options.renderInlineMarkdown && options.inlineMarkdownRanges
  );
  const fragment = needSourceLocations
    ? parse5.parseFragment(html, { sourceCodeLocationInfo: true })
    : parse5.parseFragment(html);
  const normalizedChildren = normalizeChildNodes(
    fragment.childNodes,
    {
      policy,
      allowlist,
      imageSourceMap: options.imageSourceMap,
      ids,
      diagnostics,
      renderInlineMarkdown: options.renderInlineMarkdown,
      inlineMarkdownRanges: options.inlineMarkdownRanges,
      inExplicitHtmlBlock: Boolean(options.inExplicitHtmlBlock),
      scopeId: options.scopeId,
      inAnchor: false,
      inHeading: false,
      inSvg: false,
      skipInlineMarkdown: false,
      nextScopeId
    },
    0
  );

  const safeFragment = createFragmentFromNodes(normalizedChildren);
  return {
    html: parse5.serialize(safeFragment),
    diagnostics,
    ids
  };
}

export {
  DEFAULT_ALLOWED_HTML_TAGS,
  DEFAULT_ALLOWED_SVG_TAGS,
  DROP_CONTENT_FORBIDDEN_TAGS,
  buildSanitizeAllowlist,
  isAllowedAttribute,
  isSafeLinkUrl,
  isSafeMediaUrl,
  isSafeSvgHref,
  type CompiledSanitizeAllowlist
} from "./allowlist.js";
export { stripHtmlToPlainText } from "./heading-text.js";
