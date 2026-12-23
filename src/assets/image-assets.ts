/**
 * HTML 图片与海报资源提取与 `imageSourceMap` 安全回写工具。
 *
 * 在提取阶段即依据 `colorScheme` 自动跳过被裁剪的 `#gh-*-mode-only` 与
 * `<picture><source>` 分支，避免发起多余的本地读盘或远程抓取。
 */
import * as parse5 from "parse5";
import type { DefaultTreeAdapterTypes } from "parse5";
import {
  isFenceClose,
  parseFenceOpen,
  parseHtmlFenceInfo,
  shouldRenderHtmlFence,
  type CommonMarkFenceState
} from "../fence-scanner.js";
import { normalizeHtmlRenderPolicy } from "../policy.js";
import { preprocessMixedHtmlMarkdown } from "../mixed-preprocessor.js";
import type { HtmlColorScheme, HtmlFencedMode } from "../types.js";
import {
  matchesColorScheme,
  parseFirstSrcsetUrl,
  parsePictureMediaScheme,
  stripGitHubColorSchemeFragment
} from "./color-scheme.js";

type AnyNode = DefaultTreeAdapterTypes.Node;
type ElementNode = DefaultTreeAdapterTypes.Element;

function isElement(node: AnyNode): node is ElementNode {
  return "tagName" in node;
}

function getAttr(node: ElementNode, name: string): string | undefined {
  const target = name.toLowerCase();
  return node.attrs.find((attr) => attr.name.toLowerCase() === target)?.value;
}

function setAttr(node: ElementNode, name: string, value: string): void {
  const target = name.toLowerCase();
  const existing = node.attrs.find((attr) => attr.name.toLowerCase() === target);
  if (existing) {
    existing.value = value;
  } else {
    node.attrs.push({ name: target, value });
  }
}

export interface ExtractHtmlImageSourcesOptions {
  /** 当前文档色彩模式（默认 `"light"`） */
  colorScheme?: HtmlColorScheme | undefined;
  /** 是否保留末尾 `#gh-*-mode-only` 哈希（默认 `false`，返回干净路径供 `imageSourceMap` 查询） */
  preserveSchemeFragment?: boolean | undefined;
}

export interface ExtractHtmlImageSourcesFromMarkdownOptions
  extends ExtractHtmlImageSourcesOptions {
  /** 围栏 HTML 策略（默认 `"explicit"`：仅提取显式渲染围栏，严格跳过普通 ```` ```html ```` 等代码示例） */
  fencedHtml?: HtmlFencedMode | undefined;
}

/** 剥离单行中的行内反引号代码段，避免代码示例中的 `<img>` 触发误抓图 */
function stripInlineCodeSpans(line: string): string {
  if (!line.includes("`")) {
    return line;
  }
  let result = "";
  let i = 0;
  const len = line.length;
  while (i < len) {
    if (line[i] !== "`") {
      result += line[i] ?? "";
      i += 1;
      continue;
    }
    let tickLen = 0;
    while (i + tickLen < len && line[i + tickLen] === "`") {
      tickLen += 1;
    }
    const ticks = "`".repeat(tickLen);
    const closeIdx = line.indexOf(ticks, i + tickLen);
    if (closeIdx === -1) {
      result += ticks;
      i += tickLen;
      continue;
    }
    // 确认闭合反引号数量精确匹配，避免 ``a ` b`` 提前截断
    let cursor = closeIdx;
    let foundClose = -1;
    while (cursor !== -1) {
      let runLen = 0;
      while (cursor + runLen < len && line[cursor + runLen] === "`") {
        runLen += 1;
      }
      if (runLen === tickLen) {
        foundClose = cursor;
        break;
      }
      cursor = line.indexOf(ticks, cursor + runLen);
    }
    if (foundClose !== -1) {
      i = foundClose + tickLen;
    } else {
      result += ticks;
      i += tickLen;
    }
  }
  return result;
}

/** 常见多行 HTML 容器标签（其内部 4 空格/Tab 美化缩进不得被误判为 Markdown 缩进代码块） */
const MULTILINE_HTML_CONTAINER_TAGS = new Set([
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "td",
  "th",
  "div",
  "section",
  "article",
  "figure",
  "picture",
  "details",
  "summary",
  "ul",
  "ol",
  "dl",
  "blockquote",
  "aside",
  "header",
  "footer",
  "main",
  "nav",
  "center",
  "p",
  "form"
]);

/** 按本行多行 HTML 容器开闭标签计算深度变化（忽略自闭合标签与注释） */
function updateHtmlBlockDepth(line: string, currentDepth: number): number {
  const withoutComments = line.replace(/<!--[\s\S]*?-->/gu, "");
  const tagPattern = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*?(\/?)>/gu;
  let depth = currentDepth;
  let match: RegExpExecArray | null;
  while ((match = tagPattern.exec(withoutComments)) !== null) {
    const isClose = match[1] === "/";
    const tag = (match[2] ?? "").toLowerCase();
    const isSelfClosing = match[3] === "/";
    if (!MULTILINE_HTML_CONTAINER_TAGS.has(tag) || isSelfClosing) {
      continue;
    }
    if (isClose) {
      depth = Math.max(0, depth - 1);
    } else {
      depth += 1;
    }
  }
  return depth;
}

/**
 * 从完整 Markdown 文档中提取有效 HTML 图片与视频海报资源引用。
 * 先按 CommonMark 围栏规则跳过所有非渲染代码围栏（如 ```` ```html ````、`markdown`、`xml`）
 * 并剥离正文中的行内反引号代码片段，再提取正文原生 HTML 与显式渲染围栏中的资源地址。
 *
 * 缩进代码块判定严格遵循 CommonMark：仅在 `htmlBlockDepth === 0` 且紧随空行或延续缩进代码块时跳过，
 * 确保 `<table>` / `<picture>` / `<details>` 等多行 HTML 块内 4 空格美化缩进的 `<img>` / `<source>` 绝不漏提。
 *
 * @param markdown 原始 Markdown 文档
 * @param options 色彩模式、哈希保留与围栏策略选项
 * @returns 去重且保持出现顺序的资源引用列表
 */
export function extractHtmlImageSourcesFromMarkdown(
  markdown: string,
  options: ExtractHtmlImageSourcesFromMarkdownOptions = {}
): string[] {
  if (!markdown || !markdown.includes("<")) {
    return [];
  }

  const fencedMode = options.fencedHtml ?? "explicit";
  const preprocessed = preprocessMixedHtmlMarkdown(
    markdown,
    normalizeHtmlRenderPolicy({
      rawHtml: "safe",
      fencedHtml: fencedMode,
      allowMarkdownInHtml: true
    })
  );
  const lines = preprocessed.split(/\r?\n/u);
  const htmlFragments: string[] = [];
  let activeFence: (CommonMarkFenceState & { renderHtml: boolean }) | null = null;
  let fenceBuffer: string[] = [];
  let htmlBlockDepth = 0;
  let prevLineBlank = true;
  let inIndentedCodeBlock = false;

  for (const line of lines) {
    if (activeFence) {
      if (isFenceClose(line, activeFence)) {
        if (activeFence.renderHtml && fenceBuffer.length > 0) {
          htmlFragments.push(fenceBuffer.join("\n"));
        }
        activeFence = null;
        fenceBuffer = [];
        prevLineBlank = true;
        continue;
      }
      if (activeFence.renderHtml) {
        fenceBuffer.push(line);
      }
      continue;
    }

    const open = parseFenceOpen(line);
    if (open) {
      const fenceInfo = parseHtmlFenceInfo(open.infoString);
      activeFence = {
        ...open,
        renderHtml: shouldRenderHtmlFence(fenceInfo, fencedMode)
      };
      fenceBuffer = [];
      inIndentedCodeBlock = false;
      prevLineBlank = false;
      continue;
    }

    if (!line.trim()) {
      prevLineBlank = true;
      continue;
    }

    const isIndented = /^(?: {4}|\t)/u.test(line);
    if (isIndented && htmlBlockDepth === 0 && (inIndentedCodeBlock || prevLineBlank)) {
      inIndentedCodeBlock = true;
      prevLineBlank = false;
      continue;
    }

    inIndentedCodeBlock = false;
    prevLineBlank = false;
    const strippedLine = stripInlineCodeSpans(line);
    htmlBlockDepth = updateHtmlBlockDepth(strippedLine, htmlBlockDepth);
    htmlFragments.push(strippedLine);
  }

  if (activeFence?.renderHtml && fenceBuffer.length > 0) {
    htmlFragments.push(fenceBuffer.join("\n"));
  }

  return extractHtmlImageSources(htmlFragments.join("\n"), {
    colorScheme: options.colorScheme,
    preserveSchemeFragment: options.preserveSchemeFragment
  });
}

function normalizeExtractedUrl(raw: string, preserveFragment: boolean): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return "";
  }
  return preserveFragment ? trimmed : stripGitHubColorSchemeFragment(trimmed);
}

/**
 * 从 `<picture>` 元素中按当前 `colorScheme` 解析唯一胜出的图片源 URL。
 */
export function resolvePictureWinningSrc(
  picture: ElementNode,
  colorScheme: HtmlColorScheme
): string | null {
  let matchedSourceSrc: string | null = null;
  let fallbackImgSrc: string | null = null;

  for (const child of picture.childNodes) {
    if (!isElement(child)) {
      continue;
    }
    const tag = child.tagName.toLowerCase();
    if (tag === "source" && matchedSourceSrc === null) {
      const scheme = parsePictureMediaScheme(getAttr(child, "media"));
      if (scheme === null || scheme === colorScheme) {
        const candidate = parseFirstSrcsetUrl(getAttr(child, "srcset"));
        if (candidate) {
          matchedSourceSrc = candidate;
        }
      }
    } else if (tag === "img" && fallbackImgSrc === null) {
      const src = getAttr(child, "src")?.trim();
      if (src) {
        fallbackImgSrc = src;
      }
    }
  }

  return matchedSourceSrc ?? fallbackImgSrc;
}

/**
 * 从 HTML 片段（或混有 HTML 的 Markdown 文本）中提取全部有效图片与视频海报资源引用。
 *
 * @param html 待扫描的 HTML 片段
 * @param options 色彩模式与哈希保留选项
 * @returns 去重且保持出现顺序的资源引用列表
 */
export function extractHtmlImageSources(
  html: string,
  options: ExtractHtmlImageSourcesOptions = {}
): string[] {
  if (!html || !html.includes("<")) {
    return [];
  }

  const colorScheme = options.colorScheme ?? "light";
  const preserveFragment = options.preserveSchemeFragment ?? false;
  const fragment = parse5.parseFragment(html);
  const sources = new Set<string>();

  const visit = (node: AnyNode): void => {
    if (!isElement(node)) {
      if ("childNodes" in node && Array.isArray(node.childNodes)) {
        for (const child of node.childNodes) {
          visit(child);
        }
      }
      return;
    }

    const tag = node.tagName.toLowerCase();
    if (tag === "script" || tag === "style" || tag === "textarea" || tag === "template") {
      return;
    }

    if (tag === "picture") {
      const winning = resolvePictureWinningSrc(node, colorScheme);
      if (winning) {
        const normalized = normalizeExtractedUrl(winning, preserveFragment);
        if (normalized) {
          sources.add(normalized);
        }
      }
      return;
    }

    if (tag === "img") {
      const rawSrc = getAttr(node, "src");
      if (rawSrc && matchesColorScheme(rawSrc, colorScheme)) {
        const normalized = normalizeExtractedUrl(rawSrc, preserveFragment);
        if (normalized) {
          sources.add(normalized);
        }
      }
      return;
    }

    if (tag === "video") {
      const poster = getAttr(node, "poster");
      if (poster && matchesColorScheme(poster, colorScheme)) {
        const normalized = normalizeExtractedUrl(poster, preserveFragment);
        if (normalized) {
          sources.add(normalized);
        }
      }
    }

    for (const child of node.childNodes) {
      visit(child);
    }
  };

  visit(fragment);
  return [...sources];
}

/**
 * 依据 `imageSourceMap` 回写 HTML 片段中的 `img[src]`、`source[srcset]` 与 `video[poster]`。
 * 查询时同时兼容原始键（含 `#gh-*-mode-only`）与剥离哈希后的路径键。
 *
 * @param html 原始 HTML 片段
 * @param imageSourceMap 已校验资源映射表
 * @returns 回写后的 HTML 片段
 */
export function rewriteHtmlImageSources(
  html: string,
  imageSourceMap: ReadonlyMap<string, string>
): string {
  if (!html || imageSourceMap.size === 0 || !html.includes("<")) {
    return html;
  }

  const fragment = parse5.parseFragment(html);
  const lookupMapped = (raw: string): string | undefined => {
    const trimmed = raw.trim();
    return (
      imageSourceMap.get(trimmed) ??
      imageSourceMap.get(stripGitHubColorSchemeFragment(trimmed))
    );
  };

  const visit = (node: AnyNode): void => {
    if (!isElement(node)) {
      if ("childNodes" in node && Array.isArray(node.childNodes)) {
        for (const child of node.childNodes) {
          visit(child);
        }
      }
      return;
    }

    const tag = node.tagName.toLowerCase();
    if (tag === "img") {
      const src = getAttr(node, "src");
      if (src) {
        const mapped = lookupMapped(src);
        if (mapped) {
          setAttr(node, "src", mapped);
        }
      }
    } else if (tag === "source") {
      const srcset = getAttr(node, "srcset");
      const firstUrl = parseFirstSrcsetUrl(srcset);
      if (firstUrl) {
        const mapped = lookupMapped(firstUrl);
        if (mapped) {
          setAttr(node, "srcset", mapped);
        }
      }
    } else if (tag === "video") {
      const poster = getAttr(node, "poster");
      if (poster) {
        const mapped = lookupMapped(poster);
        if (mapped) {
          setAttr(node, "poster", mapped);
        }
      }
    }

    for (const child of node.childNodes) {
      visit(child);
    }
  };

  visit(fragment);
  return parse5.serialize(fragment);
}
