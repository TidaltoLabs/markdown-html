/**
 * HTML 渲染与安全策略默认值及归一化工具。
 */
import type { HtmlRenderPolicy, PartialHtmlRenderPolicy } from "./types.js";

/** 默认安全 HTML 渲染策略（对齐 MorphDoc `M05` / `C30`–`C35` 契约） */
export const DEFAULT_HTML_RENDER_POLICY: Readonly<HtmlRenderPolicy> = Object.freeze({
  rawHtml: "safe",
  fencedHtml: "explicit",
  colorScheme: "light",
  detailsMode: "native",
  allowScopedStyle: true,
  allowMarkdownInHtml: true,
  fixCjkEmphasis: true,
  maxNestingDepth: 64,
  maxStyleBytes: 64 * 1024
});

/** 严格纯文本降级策略（彻底关闭原生 HTML 与显式渲染围栏） */
export const STRICT_PLAIN_HTML_POLICY: Readonly<HtmlRenderPolicy> = Object.freeze({
  rawHtml: "off",
  fencedHtml: "code",
  colorScheme: "light",
  detailsMode: "native",
  allowScopedStyle: false,
  allowMarkdownInHtml: false,
  fixCjkEmphasis: true,
  maxNestingDepth: 64,
  maxStyleBytes: 0
});

/**
 * 将局部策略覆写归一化为完整的 `HtmlRenderPolicy`。
 *
 * @param input 可选的局部策略覆写对象
 * @returns 经过边界钳位后的完整策略
 */
export function normalizeHtmlRenderPolicy(
  input?: PartialHtmlRenderPolicy
): HtmlRenderPolicy {
  if (!input) {
    return { ...DEFAULT_HTML_RENDER_POLICY };
  }

  const maxNestingDepth =
    typeof input.maxNestingDepth === "number" && Number.isFinite(input.maxNestingDepth)
      ? Math.max(4, Math.min(256, Math.floor(input.maxNestingDepth)))
      : DEFAULT_HTML_RENDER_POLICY.maxNestingDepth;

  const maxStyleBytes =
    typeof input.maxStyleBytes === "number" && Number.isFinite(input.maxStyleBytes)
      ? Math.max(0, Math.min(512 * 1024, Math.floor(input.maxStyleBytes)))
      : DEFAULT_HTML_RENDER_POLICY.maxStyleBytes;

  return {
    rawHtml: input.rawHtml ?? DEFAULT_HTML_RENDER_POLICY.rawHtml,
    fencedHtml: input.fencedHtml ?? DEFAULT_HTML_RENDER_POLICY.fencedHtml,
    colorScheme: input.colorScheme ?? DEFAULT_HTML_RENDER_POLICY.colorScheme,
    detailsMode: input.detailsMode ?? DEFAULT_HTML_RENDER_POLICY.detailsMode,
    allowScopedStyle: input.allowScopedStyle ?? DEFAULT_HTML_RENDER_POLICY.allowScopedStyle,
    allowMarkdownInHtml:
      input.allowMarkdownInHtml ?? DEFAULT_HTML_RENDER_POLICY.allowMarkdownInHtml,
    fixCjkEmphasis:
      input.fixCjkEmphasis ?? DEFAULT_HTML_RENDER_POLICY.fixCjkEmphasis,
    maxNestingDepth,
    maxStyleBytes
  };
}
