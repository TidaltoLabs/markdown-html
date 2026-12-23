/**
 * 面向 DOCX 转换引擎的分层混合 HTML 路由预处理器（零 DOM 依赖）。
 *
 * 将输入 Markdown 按语义确定性地划分为三类，并同步产出：
 * - `pandocMarkdown`：送往 Pandoc + `docx-media-filter.lua` 的预处理 Markdown；
 * - `browserMarkdown`：送往浏览器媒体捕获舞台的预处理 Markdown；
 * - `snapshotBlocks`：需走 300 DPI PNG 快照通道的 A 类富视觉块清单。
 *
 * 严格不变量：
 * - C 类（普通 ```` ```html ```` / `xml` / `jsx` / `vue` 等代码围栏）在双路中 100% 原样保留；
 * - A 类（显式渲染围栏、含 `<style>` / `<svg>`、Flex/Grid/渐变/圆角阴影视觉块、GitHub 多徽章 Hero
 *   及含内部 `<img>` 的复杂 HTML 块）在双路中以完全相同的 `docx-html-N` 序号严格一一对应；
 * - B 类（标准可编辑 HTML `<table>`、`<details>`、单图 `<figure>`/`<img>`、`<video>`/`<audio>`、
 *   纯文本对齐容器与段落内行内标签）保持 Word 原生可编辑与自然跨页。
 */
import * as parse5 from "parse5";
import type { DefaultTreeAdapterTypes } from "parse5";
import { stripGitHubColorSchemeFragment } from "../assets/color-scheme.js";
import {
  isFenceClose,
  parseFenceOpen,
  parseHtmlFenceInfo,
  shouldRenderHtmlFence,
  type CommonMarkFenceState
} from "../fence-scanner.js";
import { preprocessMixedHtmlMarkdown } from "../mixed-preprocessor.js";
import { normalizeHtmlRenderPolicy } from "../policy.js";
import { sanitizeHtmlFragment, stripHtmlToPlainText } from "../sanitizer/index.js";
import type {
  HtmlDiagnostic,
  HtmlSanitizeExtension,
  PartialHtmlRenderPolicy
} from "../types.js";

type AnyNode = DefaultTreeAdapterTypes.Node;
type ElementNode = DefaultTreeAdapterTypes.Element;

/** DOCX HTML 导出路由模式 */
export type DocxHtmlMode = "auto" | "snapshot" | "raw-text";

/** 判定为 A 类快照截图块的原因枚举 */
export type DocxHtmlSnapshotReason =
  | "explicit-fence"
  | "scoped-style"
  | "inline-svg"
  | "rich-layout"
  | "forced-snapshot";

/** A 类富视觉快照块元信息 */
export interface DocxHtmlSnapshotBlock {
  /** 从 1 开始递增的快照序号 */
  ordinal: number;
  /** 全局唯一快照标识（格式：`docx-html-<N>`） */
  id: string;
  /** 命中 A 类快照路由的原因 */
  reason: DocxHtmlSnapshotReason;
  /** 清洗并完成 Scoped CSS 编译后的安全 HTML */
  sanitizedHtml: string;
  /** 写入 Word 图片替代文本的摘要描述 */
  altText: string;
}

/** `prepareMarkdownForDocxHtml` 入参选项 */
export interface PrepareMarkdownForDocxHtmlOptions {
  /** HTML 路由模式（默认 `"auto"` 即分层混合路由） */
  htmlMode?: DocxHtmlMode | undefined;
  /** HTML 安全渲染策略覆写 */
  policy?: PartialHtmlRenderPolicy | undefined;
  /** 下游白名单扩展 */
  extension?: HtmlSanitizeExtension | undefined;
  /** 已校验图片资源映射表 */
  imageSourceMap?: ReadonlyMap<string, string> | undefined;
  /** 可选自定义 A 类快照占位围栏语言名（供 DOCX 转换器注入请求级随机标识防伪造注入） */
  snapshotFenceLang?: string | undefined;
}

/** DOCX 双路预处理结果 */
export interface PreparedDocxHtmlMarkdown {
  /** 送往 Pandoc 的预处理 Markdown */
  pandocMarkdown: string;
  /** 送往浏览器媒体捕获舞台的预处理 Markdown */
  browserMarkdown: string;
  /** A 类快照块列表（与双路占位符严格按 ordinal 一一对应） */
  snapshotBlocks: DocxHtmlSnapshotBlock[];
  /** 全流程安全与规整诊断项 */
  diagnostics: HtmlDiagnostic[];
}

/** Pandoc 端用于识别 A 类 HTML 快照占位的固定代码围栏语言名 */
export const DOCX_HTML_SNAPSHOT_FENCE_LANG = "md-docx-html-snapshot";

/** 常见可构成顶层 HTML 块的起始标签名集合 */
const BLOCK_START_TAGS = new Set([
  "address",
  "article",
  "aside",
  "audio",
  "blockquote",
  "center",
  "details",
  "div",
  "dl",
  "fieldset",
  "figure",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hgroup",
  "hr",
  "iframe",
  "img",
  "main",
  "nav",
  "ol",
  "p",
  "picture",
  "pre",
  "script",
  "section",
  "style",
  "svg",
  "table",
  "ul",
  "video"
]);

/** HTML 空元素（无需闭合标签） */
const VOID_HTML_TAGS = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr"
]);

/** 触发 A 类富视觉布局判定的内联 CSS 特征正则 */
const RICH_STYLE_PATTERN =
  /(?:display\s*:\s*(?:flex|inline-flex|grid|inline-grid)|linear-gradient\s*\(|radial-gradient\s*\(|conic-gradient\s*\(|box-shadow\s*:|border-radius\s*:|background-image\s*:|background\s*:[^;]*(?:gradient|url\())/iu;

function isElement(node: AnyNode): node is ElementNode {
  return "tagName" in node;
}

function getAttr(node: ElementNode, name: string): string | undefined {
  const lower = name.toLowerCase();
  return node.attrs.find((attr) => attr.name.toLowerCase() === lower)?.value;
}

function hasClass(node: ElementNode, target: string): boolean {
  const raw = getAttr(node, "class");
  return Boolean(raw && raw.split(/\s+/u).includes(target));
}

function escapeHtmlAttr(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll('"', "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

/** 拆分可选 YAML Front Matter（原样保留透传，避免元数据被 HTML 切分器误改） */
function splitFrontMatter(source: string): { frontMatter: string; body: string } {
  const match = source.match(/^---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/u);
  if (!match) {
    return { frontMatter: "", body: source };
  }
  return {
    frontMatter: match[0],
    body: source.slice(match[0].length)
  };
}

/** 统计单行 HTML 标签深度变化（仅跟踪指定根标签名） */
function updateRootTagDepth(line: string, rootTag: string, depth: number): number {
  const pattern = new RegExp(`<(\\/?)${rootTag}\\b([^>]*)>`, "giu");
  let nextDepth = depth;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(line)) !== null) {
    const isClose = match[1] === "/";
    const attrs = match[2] ?? "";
    const isSelfClosing = /\/\s*$/u.test(attrs);
    if (isClose) {
      nextDepth -= 1;
    } else if (!isSelfClosing) {
      nextDepth += 1;
    }
  }
  return nextDepth;
}

/** 判断某行是否开启一个顶层 HTML 块 */
function detectBlockHtmlOpenTag(line: string): string | null {
  const match = line.match(/^[ ]{0,3}<([a-zA-Z][a-zA-Z0-9-]*)(?=[\s/>]|$)/u);
  if (!match) {
    return null;
  }
  const tag = (match[1] ?? "").toLowerCase();
  if (!BLOCK_START_TAGS.has(tag)) {
    return null;
  }
  return tag;
}

/** 判断某行是否以行内 `<img>` / `<a><img></a>` 等纯 HTML 图片徽章行开头 */
function isStandaloneBadgeOrImgLine(line: string): boolean {
  const trimmed = line.trim();
  return /^(?:<a\b[^>]*>\s*)?<img\b[^>]*>(?:\s*<\/a>)?/iu.test(trimmed);
}

/** 从清洗后的 HTML 文本生成简短的 Word 图片 altText */
function deriveAltText(html: string, ordinal: number, explicitFallback?: string): string {
  const plain = stripHtmlToPlainText(html).replace(/\s+/gu, " ").trim();
  if (plain) {
    return plain.slice(0, 120);
  }
  return explicitFallback ?? `HTML 视觉区块 ${ordinal}`;
}

/** 递归检查 AST 节点的统计特征 */
interface HtmlAstStats {
  hasStyle: boolean;
  hasSvg: boolean;
  hasRichStyle: boolean;
  hasBadgeRow: boolean;
  hasMediaFallback: boolean;
  hasCenteredImage: boolean;
  hasPicture: boolean;
  imgCount: number;
  mediaNodes: ElementNode[];
  imgNodes: ElementNode[];
}

function inspectHtmlAst(html: string): HtmlAstStats {
  const fragment = parse5.parseFragment(html);
  const stats: HtmlAstStats = {
    hasStyle: false,
    hasSvg: false,
    hasRichStyle: false,
    hasBadgeRow: false,
    hasMediaFallback: false,
    hasCenteredImage: false,
    hasPicture: false,
    imgCount: 0,
    mediaNodes: [],
    imgNodes: []
  };

  const walk = (node: AnyNode, inCentered: boolean): void => {
    if ("childNodes" in node && Array.isArray(node.childNodes)) {
      let nextCentered = inCentered;
      if (isElement(node)) {
        const tag = node.tagName.toLowerCase();
        const style = getAttr(node, "style") ?? "";
        const align = (getAttr(node, "align") ?? "").toLowerCase();
        if (align === "center" || tag === "center") {
          nextCentered = true;
        }
        if (tag === "style") {
          stats.hasStyle = true;
        } else if (tag === "svg") {
          stats.hasSvg = true;
        } else if (tag === "picture") {
          stats.hasPicture = true;
        } else if (tag === "img") {
          stats.imgCount += 1;
          stats.imgNodes.push(node);
          if (nextCentered) {
            stats.hasCenteredImage = true;
          }
        }
        if (hasClass(node, "md-html-badge-row")) {
          stats.hasBadgeRow = true;
        }
        if (hasClass(node, "md-html-media-fallback")) {
          stats.hasMediaFallback = true;
          stats.mediaNodes.push(node);
        }
        if (style && RICH_STYLE_PATTERN.test(style)) {
          stats.hasRichStyle = true;
        }
      }
      for (const child of node.childNodes) {
        walk(child, nextCentered);
      }
    }
  };

  walk(fragment, false);
  return stats;
}

/** 获取片段顶层有意义节点（忽略纯空白文本） */
function getTopLevelMeaningfulNodes(html: string): AnyNode[] {
  const fragment = parse5.parseFragment(html);
  return fragment.childNodes.filter(
    (node) => !(node.nodeName === "#text" && !("value" in node && node.value.trim()))
  );
}

/** 转义 Markdown 图片 alt 文本里的方括号 */
function escapeMarkdownAlt(alt: string): string {
  return alt.replace(/[\[\]\r\n]+/gu, " ").trim();
}

/** 尝试将单纯包含 1 张 `<img>`（及可选 `<figcaption>`）的 B 类块归一化为标准 Markdown 图片 */
function tryConvertSingleImageToMarkdown(sanitizedHtml: string): string | null {
  const nodes = getTopLevelMeaningfulNodes(sanitizedHtml);
  if (nodes.length !== 1 || !isElement(nodes[0]!)) {
    return null;
  }
  const root = nodes[0]!;
  const rootTag = root.tagName.toLowerCase();

  let img: ElementNode | undefined;
  let caption = "";

  if (rootTag === "img") {
    img = root;
  } else if (rootTag === "figure" || rootTag === "p") {
    const meaningfulChildren = root.childNodes.filter(
      (child) => !(child.nodeName === "#text" && !("value" in child && child.value.trim()))
    );
    if (meaningfulChildren.length === 0) {
      return null;
    }
    for (const child of meaningfulChildren) {
      if (!isElement(child)) {
        return null;
      }
      const childTag = child.tagName.toLowerCase();
      if (childTag === "img" && !img) {
        img = child;
      } else if (rootTag === "figure" && childTag === "figcaption") {
        caption = stripHtmlToPlainText(parse5.serialize(child)).replace(/\s+/gu, " ").trim();
      } else {
        return null;
      }
    }
  } else {
    return null;
  }

  if (!img) {
    return null;
  }
  const src = getAttr(img, "src");
  if (!src) {
    return null;
  }
  const cleanSrc = stripGitHubColorSchemeFragment(src);
  const alt = escapeMarkdownAlt(getAttr(img, "alt") ?? caption);
  if (caption) {
    return `![${alt}](${cleanSrc})\n\n*${caption}*`;
  }
  return `![${alt}](${cleanSrc})`;
}

/** 尝试将 `<video>` / `<audio>` 静态降级卡片转为原生 Word 可读段落 */
function tryConvertMediaFallbackToMarkdown(sanitizedHtml: string): string | null {
  const nodes = getTopLevelMeaningfulNodes(sanitizedHtml);
  if (nodes.length !== 1 || !isElement(nodes[0]!)) {
    return null;
  }
  const root = nodes[0]!;
  if (!hasClass(root, "md-html-media-fallback")) {
    return null;
  }
  const text = stripHtmlToPlainText(parse5.serialize(root)).replace(/\s+/gu, " ").trim();
  const linkNode = findFirstElementByTag(root, "a");
  const href = linkNode ? getAttr(linkNode, "href") : undefined;
  if (href) {
    return `> ${text || "嵌入媒体资源"}（[${href}](${href})）`;
  }
  return `> ${text || "嵌入媒体资源（静态打印预览不支持播放）"}`;
}

function findFirstElementByTag(node: AnyNode, target: string): ElementNode | undefined {
  if (isElement(node) && node.tagName.toLowerCase() === target) {
    return node;
  }
  if ("childNodes" in node && Array.isArray(node.childNodes)) {
    for (const child of node.childNodes) {
      const found = findFirstElementByTag(child, target);
      if (found) {
        return found;
      }
    }
  }
  return undefined;
}

/** 拆分顶层 `<details><summary>...</summary>...</details>` 为标题与正文以便原生展开编辑 */
function trySplitDetailsBlock(rawHtml: string): { summary: string; body: string } | null {
  const trimmed = rawHtml.trim();
  const match = trimmed.match(/^<details\b[^>]*>([\s\S]*)<\/details>\s*$/iu);
  if (!match) {
    return null;
  }
  const inner = match[1] ?? "";
  const summaryMatch = inner.match(/^\s*<summary\b[^>]*>([\s\S]*?)<\/summary>([\s\S]*)$/iu);
  if (!summaryMatch) {
    return { summary: "折叠详情", body: inner.trim() };
  }
  const summaryText = stripHtmlToPlainText(summaryMatch[1] ?? "").replace(/\s+/gu, " ").trim();
  return {
    summary: summaryText || "折叠详情",
    body: (summaryMatch[2] ?? "").trim()
  };
}

/** 判定清洗后的 HTML 块应归入 A 类快照的精确原因（返回 `null` 表示可归入 B 类原生编辑） */
function classifySnapshotReason(
  rawHtml: string,
  sanitizedHtml: string,
  htmlMode: DocxHtmlMode
): DocxHtmlSnapshotReason | null {
  if (htmlMode === "snapshot") {
    return "forced-snapshot";
  }
  const stats = inspectHtmlAst(sanitizedHtml);
  const rawHasPicture = /<picture\b/iu.test(rawHtml);
  const rawHasStyle = /<style\b/iu.test(rawHtml);
  const rawHasSvg = /<svg\b/iu.test(rawHtml);

  if (stats.hasStyle || rawHasStyle) {
    return "scoped-style";
  }
  if (stats.hasSvg || rawHasSvg) {
    return "inline-svg";
  }
  if (
    stats.hasRichStyle ||
    stats.hasBadgeRow ||
    stats.hasCenteredImage ||
    stats.hasPicture ||
    rawHasPicture ||
    stats.imgCount >= 2
  ) {
    return "rich-layout";
  }
  // 任意未被识别为纯单图归一化的残留 <img>，均升格为 A 类快照以确保 media_map.image 零失配
  if (stats.imgCount > 0) {
    return "rich-layout";
  }
  return null;
}

/** 构造 A 类快照块在双路 Markdown 中的占位片段 */
function createSnapshotPlaceholders(
  snapshot: DocxHtmlSnapshotBlock,
  rawOrSanitizedInnerHtml: string,
  snapshotFenceLang: string
): { pandoc: string; browser: string } {
  const payload = JSON.stringify({
    id: snapshot.id,
    ordinal: snapshot.ordinal,
    altText: snapshot.altText
  });
  const pandoc = `\`\`\`${snapshotFenceLang}\n${payload}\n\`\`\``;
  const scopeId = `hb-docx-${snapshot.ordinal}`;
  const altAttr = escapeHtmlAttr(snapshot.altText);
  // 浏览器侧输出单层 .md-html-block 容器并挂载确定性快照标识
  const browser = `<div class="md-html-block" data-md-html-scope="${scopeId}" data-md-docx-html-snapshot="${snapshot.id}" data-md-docx-html-alt="${altAttr}">${rawOrSanitizedInnerHtml}</div>`;
  return { pandoc, browser };
}

/**
 * 将包含围栏与内嵌 HTML 的 Markdown 按方案 C（分层混合路由）预处理为双路确定性 Markdown。
 *
 * @param markdown 原始 Markdown 文本（支持含或不含 YAML Front Matter）
 * @param options 路由模式、HTML 安全策略与资源映射
 * @returns `pandocMarkdown`、`browserMarkdown`、`snapshotBlocks` 与诊断列表
 */
export function prepareMarkdownForDocxHtml(
  markdown: string,
  options: PrepareMarkdownForDocxHtmlOptions = {}
): PreparedDocxHtmlMarkdown {
  const htmlMode: DocxHtmlMode = options.htmlMode ?? "auto";
  const snapshotFenceLang =
    options.snapshotFenceLang?.trim().replace(/[^a-zA-Z0-9_-]/gu, "") ||
    DOCX_HTML_SNAPSHOT_FENCE_LANG;
  if (!markdown || htmlMode === "raw-text") {
    return {
      pandocMarkdown: markdown,
      browserMarkdown: markdown,
      snapshotBlocks: [],
      diagnostics: []
    };
  }

  const { frontMatter, body } = splitFrontMatter(markdown);
  const policy = normalizeHtmlRenderPolicy({
    ...options.policy,
    // DOCX 印刷输出统一按浅色纸面与折叠全展开处理
    colorScheme: options.policy?.colorScheme ?? "light",
    detailsMode: options.policy?.detailsMode ?? "expand-all"
  });

  const preprocessedBody = preprocessMixedHtmlMarkdown(body, policy);
  const diagnostics: HtmlDiagnostic[] = [];
  const snapshotBlocks: DocxHtmlSnapshotBlock[] = [];
  const pandocParts: string[] = [];
  const browserParts: string[] = [];

  const pushSnapshot = (
    rawHtml: string,
    reason: DocxHtmlSnapshotReason,
    explicitFallback?: string
  ): void => {
    const ordinal = snapshotBlocks.length + 1;
    const id = `docx-html-${ordinal}`;
    const scopeId = `hb-docx-${ordinal}`;
    const sanitized = sanitizeHtmlFragment(rawHtml, {
      policy,
      extension: options.extension,
      imageSourceMap: options.imageSourceMap,
      inExplicitHtmlBlock: true,
      scopeId,
      diagnostics
    });
    const snapshot: DocxHtmlSnapshotBlock = {
      ordinal,
      id,
      reason,
      sanitizedHtml: sanitized.html,
      altText: deriveAltText(sanitized.html, ordinal, explicitFallback)
    };
    snapshotBlocks.push(snapshot);
    const placeholders = createSnapshotPlaceholders(snapshot, sanitized.html, snapshotFenceLang);
    pandocParts.push(placeholders.pandoc);
    browserParts.push(placeholders.browser);
  };

  const processHtmlBlock = (rawBlock: string): void => {
    // 非强制快照模式下，先处理可编辑 <details> 展开（递归处理正文以便内部图片/样式准确分流）
    if (htmlMode === "auto") {
      const details = trySplitDetailsBlock(rawBlock);
      if (details) {
        const headingLine = `**${details.summary}**`;
        pandocParts.push(headingLine);
        browserParts.push(headingLine);
        if (details.body) {
          const inner = prepareMarkdownForDocxHtml(details.body, {
            htmlMode,
            policy,
            extension: options.extension,
            imageSourceMap: options.imageSourceMap,
            snapshotFenceLang
          });
          // 重编号内部快照，避免与外层序号冲突
          if (inner.snapshotBlocks.length === 0) {
            pandocParts.push(inner.pandocMarkdown);
            browserParts.push(inner.browserMarkdown);
            diagnostics.push(...inner.diagnostics);
          } else {
            pushSnapshot(rawBlock, "rich-layout", details.summary);
          }
        }
        return;
      }
    }

    const sanitizedPreview = sanitizeHtmlFragment(rawBlock, {
      policy,
      extension: options.extension,
      imageSourceMap: options.imageSourceMap,
      inExplicitHtmlBlock: false,
      diagnostics: []
    });

    // 全部被安全清洗器剔除的高危块（如独立 <script>）直接丢弃，避免产生空占位图
    if (!sanitizedPreview.html.trim()) {
      sanitizeHtmlFragment(rawBlock, {
        policy,
        extension: options.extension,
        imageSourceMap: options.imageSourceMap,
        inExplicitHtmlBlock: false,
        diagnostics
      });
      return;
    }

    if (htmlMode === "auto") {
      // B 类 1：单图 <figure>/<img>/<p><img></p> 归一化为标准 Markdown 图片
      const singleImageMd = tryConvertSingleImageToMarkdown(sanitizedPreview.html);
      if (singleImageMd !== null) {
        pandocParts.push(singleImageMd);
        browserParts.push(singleImageMd);
        return;
      }

      // B 类 2：<video>/<audio> 静态降级卡片转为可读引用段落
      const mediaFallbackMd = tryConvertMediaFallbackToMarkdown(sanitizedPreview.html);
      if (mediaFallbackMd !== null) {
        pandocParts.push(mediaFallbackMd);
        browserParts.push(mediaFallbackMd);
        return;
      }
    }

    const reason = classifySnapshotReason(rawBlock, sanitizedPreview.html, htmlMode);
    if (reason) {
      pushSnapshot(rawBlock, reason);
      return;
    }

    // B 类 3：标准可编辑语义 HTML（table、纯文本对齐 div/p、ul/ol、h1-h6 等）
    diagnostics.push(...sanitizedPreview.diagnostics);
    pandocParts.push(sanitizedPreview.html);
    browserParts.push(sanitizedPreview.html);
  };

  const lines = preprocessedBody.split(/\r?\n/u);
  let activeFence: (CommonMarkFenceState & { renderHtml: boolean }) | null = null;
  let fenceLines: string[] = [];
  let plainBuffer: string[] = [];

  const flushPlainBuffer = (): void => {
    if (plainBuffer.length === 0) {
      return;
    }
    const text = plainBuffer.join("\n");
    pandocParts.push(text);
    browserParts.push(text);
    plainBuffer = [];
  };

  let idx = 0;
  while (idx < lines.length) {
    const line = lines[idx] ?? "";

    if (activeFence) {
      if (isFenceClose(line, activeFence)) {
        if (activeFence.renderHtml) {
          pushSnapshot(fenceLines.join("\n"), "explicit-fence");
        } else {
          const fullFence = [...fenceLines, line].join("\n");
          pandocParts.push(fullFence);
          browserParts.push(fullFence);
        }
        activeFence = null;
        fenceLines = [];
      } else {
        fenceLines.push(line);
      }
      idx += 1;
      continue;
    }

    const openFence = parseFenceOpen(line);
    if (openFence) {
      flushPlainBuffer();
      const fenceInfo = parseHtmlFenceInfo(openFence.infoString);
      const renderHtml = shouldRenderHtmlFence(fenceInfo, policy.fencedHtml);
      activeFence = { ...openFence, renderHtml };
      if (renderHtml) {
        fenceLines = [];
      } else {
        const lowerLang = fenceInfo.lang.toLowerCase();
        const isReservedSnapshotLang =
          lowerLang === DOCX_HTML_SNAPSHOT_FENCE_LANG ||
          lowerLang === snapshotFenceLang.toLowerCase();
        if (isReservedSnapshotLang) {
          diagnostics.push({
            code: "DOCX_HTML_SNAPSHOT_FENCE_ESCAPED",
            severity: "warning",
            message: `检测到用户原文包含保留快照围栏语言 "${fenceInfo.lang}"，已安全降级为 text 代码块防伪造注入`
          });
          // 仅将围栏主语言降级为 text，完整保留用户代码体与围栏字符
          const escapedOpenLine = line.replace(
            new RegExp(`^([ ]{0,3}(?:\`{3,}|~{3,})\\s*)${fenceInfo.lang.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&")}(?=\\s|$)`, "iu"),
            "$1text"
          );
          fenceLines = [escapedOpenLine];
        } else {
          fenceLines = [line];
        }
      }
      idx += 1;
      continue;
    }

    const htmlOpenTag = detectBlockHtmlOpenTag(line);
    if (htmlOpenTag && (policy.rawHtml === "safe" || htmlMode === "snapshot")) {
      flushPlainBuffer();
      const blockLines: string[] = [line];

      if (VOID_HTML_TAGS.has(htmlOpenTag)) {
        // 连续独立图片/徽章行合并为同一块，便于准确识别 GitHub 徽章行
        while (idx + 1 < lines.length && isStandaloneBadgeOrImgLine(lines[idx + 1] ?? "")) {
          idx += 1;
          blockLines.push(lines[idx] ?? "");
        }
        processHtmlBlock(blockLines.join("\n"));
        idx += 1;
        continue;
      }

      let depth = updateRootTagDepth(line, htmlOpenTag, 0);
      while (depth > 0 && idx + 1 < lines.length) {
        idx += 1;
        const nextLine = lines[idx] ?? "";
        blockLines.push(nextLine);
        depth = updateRootTagDepth(nextLine, htmlOpenTag, depth);
      }
      processHtmlBlock(blockLines.join("\n"));
      idx += 1;
      continue;
    }

    plainBuffer.push(line);
    idx += 1;
  }

  // 处理未闭合围栏的收尾兜底
  if (activeFence) {
    if (activeFence.renderHtml) {
      pushSnapshot(fenceLines.join("\n"), "explicit-fence");
    } else {
      const fullFence = fenceLines.join("\n");
      pandocParts.push(fullFence);
      browserParts.push(fullFence);
    }
  }
  flushPlainBuffer();

  return {
    pandocMarkdown: `${frontMatter}${pandocParts.join("\n\n")}`,
    browserMarkdown: `${frontMatter}${browserParts.join("\n\n")}`,
    snapshotBlocks,
    diagnostics
  };
}
