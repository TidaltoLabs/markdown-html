/**
 * HTML/CSS 安全清洗与规整诊断的结构化脱敏汇总器。
 *
 * 仅输出机器可读计数与错误码分桶，不回显任何原始标签/属性/URL/CSS 值，
 * 供 Web 界面、`markdown-document` 与 `morphdoc-server` 共享同一统计口径。
 */
import type { HtmlDiagnostic, HtmlDiagnosticSummary } from "./types.js";

const BLOCKED_TAG_CODES = new Set([
  "HTML_TAG_BLOCKED",
  "HTML_STYLE_TAG_BLOCKED",
  "HTML_MAX_DEPTH_EXCEEDED"
]);

const BLOCKED_EVENT_ATTR_CODES = new Set(["HTML_EVENT_ATTR_BLOCKED"]);

const BLOCKED_URL_CODES = new Set(["HTML_UNSAFE_URL_BLOCKED"]);

/**
 * 将 `HtmlDiagnostic[]` 汇总为脱敏结构化统计对象。
 *
 * - `info` 级别诊断（如 `CSS_IMPORTANT_STRIPPED`、`HTML_DUPLICATE_ID_DEDUPED`、`HTML_MEDIA_DEGRADED`）
 *   仅计入 `total` 与 `byCode`，不计入 `blockedTotal` 与 `categories`；
 * - 全部 `warning` / `error` 级别拦截项按 5 大类别归类，且五类之和严格等于 `blockedTotal`。
 *
 * @param diagnostics 原始诊断列表
 * @returns 结构化脱敏计数汇总
 */
export function summarizeHtmlDiagnostics(
  diagnostics: readonly HtmlDiagnostic[]
): HtmlDiagnosticSummary {
  const byCode: Record<string, number> = {};
  let blockedTags = 0;
  let blockedEventAttrs = 0;
  let blockedUrls = 0;
  let blockedCss = 0;
  let otherBlocked = 0;

  for (const diag of diagnostics) {
    byCode[diag.code] = (byCode[diag.code] ?? 0) + 1;

    if (diag.severity !== "warning" && diag.severity !== "error") {
      continue;
    }

    if (BLOCKED_TAG_CODES.has(diag.code)) {
      blockedTags += 1;
    } else if (BLOCKED_EVENT_ATTR_CODES.has(diag.code)) {
      blockedEventAttrs += 1;
    } else if (BLOCKED_URL_CODES.has(diag.code)) {
      blockedUrls += 1;
    } else if (diag.code.startsWith("CSS_")) {
      blockedCss += 1;
    } else {
      otherBlocked += 1;
    }
  }

  const blockedTotal =
    blockedTags + blockedEventAttrs + blockedUrls + blockedCss + otherBlocked;

  return {
    total: diagnostics.length,
    blockedTotal,
    categories: {
      blockedTags,
      blockedEventAttrs,
      blockedUrls,
      blockedCss,
      otherBlocked
    },
    byCode
  };
}
