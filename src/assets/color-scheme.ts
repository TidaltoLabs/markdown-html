/**
 * GitHub `#gh-light-mode-only` / `#gh-dark-mode-only` 哈希与 `<picture>` 媒体查询解析工具。
 */
import type { HtmlColorScheme } from "../types.js";

const GH_LIGHT_FRAGMENT_PATTERN = /#gh-light-mode-only$/iu;
const GH_DARK_FRAGMENT_PATTERN = /#gh-dark-mode-only$/iu;
const PREFERS_SCHEME_PATTERN = /\(\s*prefers-color-scheme\s*:\s*(light|dark)\s*\)/iu;

/**
 * 探测 URL 末尾是否带有 GitHub 深浅模式限定哈希。
 *
 * @param url 原始 URL 或相对路径
 * @returns `"light"`、`"dark"` 或 `null`
 */
export function detectGitHubColorSchemeFragment(url: string): HtmlColorScheme | null {
  const trimmed = url.trim();
  if (GH_LIGHT_FRAGMENT_PATTERN.test(trimmed)) {
    return "light";
  }
  if (GH_DARK_FRAGMENT_PATTERN.test(trimmed)) {
    return "dark";
  }
  return null;
}

/**
 * 剥离 URL 末尾的 `#gh-light-mode-only` / `#gh-dark-mode-only` 哈希片段。
 *
 * @param url 原始 URL 或相对路径
 * @returns 清理后的 URL
 */
export function stripGitHubColorSchemeFragment(url: string): string {
  return url
    .trim()
    .replace(GH_LIGHT_FRAGMENT_PATTERN, "")
    .replace(GH_DARK_FRAGMENT_PATTERN, "");
}

/**
 * 判断指定 URL（含可选 `#gh-*-mode-only` 哈希）在当前文档色彩模式下是否应保留。
 *
 * @param url 原始 URL
 * @param activeScheme 当前文档色彩模式
 */
export function matchesColorScheme(url: string, activeScheme: HtmlColorScheme): boolean {
  const declared = detectGitHubColorSchemeFragment(url);
  if (!declared) {
    return true;
  }
  return declared === activeScheme;
}

/**
 * 解析 `<source media="...">` 中的 `prefers-color-scheme` 条件。
 *
 * @param mediaAttr `media` 属性字符串
 * @returns 命中的色彩模式，非色彩查询返回 `null`
 */
export function parsePictureMediaScheme(mediaAttr: string | undefined): HtmlColorScheme | null {
  if (!mediaAttr) {
    return null;
  }
  const match = mediaAttr.match(PREFERS_SCHEME_PATTERN);
  if (!match?.[1]) {
    return null;
  }
  return match[1].toLowerCase() === "dark" ? "dark" : "light";
}

/**
 * 从 HTML `srcset` 属性中提取首选资源 URL（忽略宽度/像素倍率描述符）。
 *
 * @param srcset `srcset` 属性值
 * @returns 提取到的主 URL，无有效候选返回 `null`
 */
export function parseFirstSrcsetUrl(srcset: string | undefined): string | null {
  if (!srcset) {
    return null;
  }
  const firstCandidate = srcset.split(",")[0]?.trim();
  if (!firstCandidate) {
    return null;
  }
  const url = firstCandidate.split(/\s+/u)[0]?.trim();
  return url || null;
}
