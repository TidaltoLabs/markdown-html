/**
 * 标题、大纲与封面元信息纯文本提取工具。
 *
 * 使用 `parse5.parseFragment` 剥离内联 HTML 标签并解码实体、合并多余空白，
 * 确保如 `## <span style="color:#c0392b">核心</span> 架构 <sub>v2</sub>`
 * 在大纲、滚动同步锚点与封面标题中显示为 `"核心 架构 v2"`。
 */
import * as parse5 from "parse5";
import type { DefaultTreeAdapterTypes } from "parse5";
import { DROP_CONTENT_FORBIDDEN_TAGS } from "./allowlist.js";

type AnyNode = DefaultTreeAdapterTypes.Node;

function collectText(node: AnyNode, parts: string[]): void {
  if (node.nodeName === "#text" && "value" in node) {
    parts.push(node.value);
    return;
  }
  if ("tagName" in node) {
    const tag = node.tagName.toLowerCase();
    if (tag === "style" || DROP_CONTENT_FORBIDDEN_TAGS.has(tag)) {
      return;
    }
    if (tag === "br") {
      parts.push(" ");
      return;
    }
  }
  if ("childNodes" in node && Array.isArray(node.childNodes)) {
    for (const child of node.childNodes) {
      collectText(child, parts);
    }
  }
}

/**
 * 剥离字符串中的 HTML 标签并将 HTML 实体解码为规范化纯文本。
 *
 * @param input 可能包含内联 HTML 的标题或文本
 * @returns 合并多余空白后的纯文本
 */
export function stripHtmlToPlainText(input: string): string {
  if (!input) {
    return "";
  }
  if (!input.includes("<") && !input.includes("&")) {
    return input.replace(/\s+/gu, " ").trim();
  }
  const fragment = parse5.parseFragment(input);
  const parts: string[] = [];
  collectText(fragment, parts);
  return parts.join("").replace(/\s+/gu, " ").trim();
}
