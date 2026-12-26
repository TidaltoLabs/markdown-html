/**
 * 基于 `parse5` AST 的安全清洗、语义规整与冲突合并核心实现。
 *
 * 依次执行：
 * 1. 超深嵌套展平保护（防 DoS）；
 * 2. 危险标签与子树剔除；
 * 3. `<style>` 作用域编译（仅显式 `.md-html-block` 容器内且 `allowScopedStyle: true` 时保留）；
 * 4. GitHub 深浅模式双图裁剪（`#gh-*-mode-only` 与 `<picture><source>` 择一）；
 * 5. `<video>`/`<audio>` 静态降级卡片；
 * 6. 嵌套 `<a>` 降级、`<h1>`–`<h6>` 重复标题归并、`<details>` 打印展开；
 * 7. 属性/URI 白名单过滤、`class` 有序并集、`id` 全篇唯一去重、`css-tree` 内联 `style` 顺序保真清洗；
 * 8. 表现属性与内联 `style` 优先级协同（表格对齐 `style` > `align` > `data-align`）；
 * 9. 徽章行（`.md-html-badge-row`）自动识别（必须在深浅双图裁剪后执行）；
 * 10. 受控安全容器文本节点的行内 Markdown 补全回调（跳过 `pre`/`code`/`style`/`svg`/`textarea`/`a`/`.md-html-block`）。
 */
import * as parse5 from "parse5";
import type { DefaultTreeAdapterTypes } from "parse5";
import {
  matchesColorScheme,
  stripGitHubColorSchemeFragment
} from "../assets/color-scheme.js";
import { resolvePictureWinningSrc } from "../assets/image-assets.js";
import { compileScopedStyle } from "../css/scoped-style.js";
import { sanitizeInlineStyle } from "../css/inline-style.js";
import type { HtmlDiagnostic, HtmlRenderPolicy } from "../types.js";
import {
  DROP_CONTENT_FORBIDDEN_TAGS,
  isAllowedAttribute,
  isSafeLinkUrl,
  isSafeMediaUrl,
  isSafeSvgHref,
  type CompiledSanitizeAllowlist
} from "./allowlist.js";

type AnyNode = DefaultTreeAdapterTypes.Node;
type ChildNode = DefaultTreeAdapterTypes.ChildNode;
type ElementNode = DefaultTreeAdapterTypes.Element;
type TextNode = DefaultTreeAdapterTypes.TextNode;
type DocumentFragment = DefaultTreeAdapterTypes.DocumentFragment;

const HTML_NS = "http://www.w3.org/1999/xhtml" as ElementNode["namespaceURI"];

/** 禁止触发行内 Markdown 补全的容器标签 */
const SKIP_INLINE_MD_TAGS = new Set([
  "pre",
  "code",
  "style",
  "script",
  "textarea",
  "svg",
  "a",
  "kbd",
  "samp",
  "var"
]);

/** 常见块级元素标签（用于徽章行检测与 `<p>` 规整） */
const BLOCK_LEVEL_TAGS = new Set([
  "address",
  "article",
  "aside",
  "blockquote",
  "center",
  "details",
  "div",
  "dl",
  "figcaption",
  "figure",
  "footer",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "li",
  "main",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "table",
  "ul"
]);

/** 标题标签集合 */
const HEADING_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"]);

/** 允许识别徽章行的容器标签 */
const BADGE_CONTAINER_TAGS = new Set(["p", "div", "center"]);

/** 安全表现属性 `align` 允许值 */
const ALLOWED_ALIGN_VALUES = new Set(["left", "center", "right", "justify"]);
/** 安全表现属性 `valign` 允许值 */
const ALLOWED_VALIGN_VALUES = new Set(["top", "middle", "bottom", "baseline"]);

export interface NormalizeContext {
  policy: HtmlRenderPolicy;
  allowlist: CompiledSanitizeAllowlist;
  imageSourceMap?: ReadonlyMap<string, string> | undefined;
  ids: Set<string>;
  diagnostics: HtmlDiagnostic[];
  renderInlineMarkdown?: ((text: string) => string) | undefined;
  inlineMarkdownRanges?: ReadonlyArray<readonly [number, number]> | undefined;
  inExplicitHtmlBlock: boolean;
  scopeId?: string | undefined;
  inAnchor: boolean;
  inHeading: boolean;
  inSvg: boolean;
  skipInlineMarkdown: boolean;
  nextScopeId: () => string;
}

function isElement(node: AnyNode): node is ElementNode {
  return "tagName" in node;
}

function isText(node: AnyNode): node is TextNode {
  return node.nodeName === "#text";
}

function getAttr(node: ElementNode, name: string): string | undefined {
  const lower = name.toLowerCase();
  return node.attrs.find((attr) => attr.name.toLowerCase() === lower)?.value;
}

function setAttr(node: ElementNode, name: string, value: string): void {
  const lower = name.toLowerCase();
  const existing = node.attrs.find((attr) => attr.name.toLowerCase() === lower);
  if (existing) {
    existing.value = value;
  } else {
    node.attrs.push({ name: lower, value });
  }
}

function removeAttr(node: ElementNode, name: string): void {
  const lower = name.toLowerCase();
  node.attrs = node.attrs.filter((attr) => attr.name.toLowerCase() !== lower);
}

/** 合并并去重有序 class 列表 */
function mergeClassList(existing: string | undefined, extra: readonly string[]): string {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const token of [...(existing?.split(/\s+/u) ?? []), ...extra]) {
    const clean = token.trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      result.push(clean);
    }
  }
  return result.join(" ");
}

function hasClass(node: ElementNode, className: string): boolean {
  const value = getAttr(node, "class");
  if (!value) {
    return false;
  }
  return value.split(/\s+/u).includes(className);
}

function addClass(node: ElementNode, className: string): void {
  setAttr(node, "class", mergeClassList(getAttr(node, "class"), [className]));
}

function createElement(
  tagName: string,
  attrs: Array<{ name: string; value: string }>,
  childNodes: ChildNode[] = []
): ElementNode {
  const el: ElementNode = {
    nodeName: tagName,
    tagName,
    attrs,
    namespaceURI: HTML_NS,
    parentNode: null,
    childNodes
  };
  for (const child of childNodes) {
    child.parentNode = el;
  }
  return el;
}

function createText(value: string): TextNode {
  return {
    nodeName: "#text",
    value,
    parentNode: null
  };
}

function getTextContent(node: AnyNode): string {
  if (isText(node)) {
    return node.value;
  }
  if (!("childNodes" in node) || !Array.isArray(node.childNodes)) {
    return "";
  }
  return node.childNodes.map(getTextContent).join("");
}

/** 提取并校验图片资源映射（兼容原始带哈希键与去哈希干净键） */
function resolveImageUrl(
  rawUrl: string,
  imageSourceMap?: ReadonlyMap<string, string>
): string {
  const trimmed = rawUrl.trim();
  if (!imageSourceMap || imageSourceMap.size === 0) {
    return trimmed;
  }
  return (
    imageSourceMap.get(trimmed) ??
    imageSourceMap.get(stripGitHubColorSchemeFragment(trimmed)) ??
    trimmed
  );
}

/** 分配全局唯一 `id`（冲突时追加 `-2`、`-3` 后缀并记录诊断） */
function deduplicateId(rawId: string, ctx: NormalizeContext): string {
  const base = rawId.trim();
  if (!base) {
    return "";
  }
  if (!ctx.ids.has(base)) {
    ctx.ids.add(base);
    return base;
  }
  let suffix = 2;
  while (ctx.ids.has(`${base}-${suffix}`)) {
    suffix += 1;
  }
  const unique = `${base}-${suffix}`;
  ctx.ids.add(unique);
  ctx.diagnostics.push({
    code: "HTML_DUPLICATE_ID_DEDUPED",
    severity: "info",
    message: "检测到重复 id，已自动附加唯一后缀去重",
    ...(ctx.scopeId ? { scopeId: ctx.scopeId } : {})
  });
  return unique;
}

/** 校验并清洗元素上的 `width` / `height` 表现属性 */
function sanitizeDimensionAttr(raw: string): string | null {
  const trimmed = raw.trim();
  if (/^\d{1,5}(?:\.\d{1,2})?(?:px|%)?$/iu.test(trimmed)) {
    return trimmed;
  }
  return null;
}

/** 将 `<picture>` 规范化为唯一胜出的 `<img>` 节点 */
function convertPictureToImg(picture: ElementNode, ctx: NormalizeContext): ElementNode | null {
  const winningSrc = resolvePictureWinningSrc(picture, ctx.policy.colorScheme);
  if (!winningSrc) {
    return null;
  }
  const fallbackImg = picture.childNodes.find(
    (child): child is ElementNode => isElement(child) && child.tagName.toLowerCase() === "img"
  );
  const attrs: Array<{ name: string; value: string }> = fallbackImg
    ? fallbackImg.attrs.map((a) => ({ name: a.name, value: a.value }))
    : [];
  const img = createElement("img", attrs);
  setAttr(img, "src", winningSrc);
  return img;
}

/** 将 `<video>` / `<audio>` 降级为静态语义卡片 `<figure class="md-html-media-fallback">` */
function convertMediaFallback(el: ElementNode, ctx: NormalizeContext): ElementNode {
  const tag = el.tagName.toLowerCase();
  const isVideo = tag === "video";
  const children: ChildNode[] = [];
  const rawPoster = isVideo ? getAttr(el, "poster") : undefined;

  if (rawPoster && matchesColorScheme(rawPoster, ctx.policy.colorScheme)) {
    const resolvedPoster = resolveImageUrl(rawPoster, ctx.imageSourceMap);
    if (isSafeMediaUrl(resolvedPoster)) {
      children.push(
        createElement("img", [
          { name: "src", value: resolvedPoster },
          { name: "alt", value: "视频封面预览" },
          { name: "class", value: "md-html-media-fallback__poster" }
        ])
      );
    }
  }

  let mediaSrc = getAttr(el, "src")?.trim() ?? "";
  if (!mediaSrc) {
    const sourceChild = el.childNodes.find(
      (child): child is ElementNode =>
        isElement(child) &&
        child.tagName.toLowerCase() === "source" &&
        Boolean(getAttr(child, "src")?.trim())
    );
    mediaSrc = sourceChild ? (getAttr(sourceChild, "src")?.trim() ?? "") : "";
  }

  const label = isVideo ? "视频内容（静态导出已降级）" : "音频内容（静态导出已降级）";
  const captionChildren: ChildNode[] = [createText(label)];
  if (mediaSrc && isSafeLinkUrl(mediaSrc)) {
    captionChildren.push(createText("："));
    captionChildren.push(
      createElement(
        "a",
        [
          { name: "href", value: mediaSrc },
          { name: "rel", value: "noopener noreferrer" }
        ],
        [createText("查看原媒体")]
      )
    );
  }
  children.push(createElement("figcaption", [], captionChildren));

  ctx.diagnostics.push({
    code: "HTML_MEDIA_DEGRADED",
    severity: "info",
    message: `已将 <${tag}> 降级为静态语义卡片`,
    tag,
    ...(ctx.scopeId ? { scopeId: ctx.scopeId } : {})
  });

  return createElement(
    "figure",
    [
      { name: "class", value: "md-html-media-fallback" },
      { name: "data-media-kind", value: tag }
    ],
    children
  );
}

/** 清洗单个元素节点上的全部属性（含 CSS 内联样式与 6 层级联协同） */
function sanitizeElementAttributes(el: ElementNode, tag: string, ctx: NormalizeContext): void {
  const nextAttrs: Array<{ name: string; value: string }> = [];
  let hasInlineTextAlign = false;
  let alignValue: string | undefined;

  for (const attr of el.attrs) {
    const name = attr.name.toLowerCase();
    const rawVal = attr.value;

    // 剥离非标准 `markdown="1|block|span"` 辅助标记属性
    if (name === "markdown") {
      continue;
    }

    // SVG 内部仅放行片段引用 `#id`
    if (ctx.inSvg && (name === "href" || name === "xlink:href")) {
      if (isSafeSvgHref(rawVal)) {
        nextAttrs.push({ name, value: rawVal.trim() });
      }
      continue;
    }

    if (!isAllowedAttribute(tag, name, ctx.allowlist)) {
      if (name.startsWith("on")) {
        ctx.diagnostics.push({
          code: "HTML_EVENT_ATTR_BLOCKED",
          severity: "warning",
          message: "已拦截危险事件属性（on*）",
          tag,
          ...(ctx.scopeId ? { scopeId: ctx.scopeId } : {})
        });
      }
      continue;
    }

    if (name === "style") {
      const cleanedStyle = sanitizeInlineStyle(rawVal, {
        extraAllowedStyles: ctx.allowlist.extraAllowedStyles,
        diagnostics: ctx.diagnostics,
        scopeId: ctx.scopeId
      });
      if (cleanedStyle) {
        nextAttrs.push({ name: "style", value: cleanedStyle });
        if (/(?:^|;)\s*text-align\s*:/iu.test(cleanedStyle)) {
          hasInlineTextAlign = true;
        }
      }
      continue;
    }

    if (name === "class") {
      const merged = mergeClassList(rawVal, []);
      if (merged) {
        nextAttrs.push({ name: "class", value: merged });
      }
      continue;
    }

    if (name === "id") {
      const unique = deduplicateId(rawVal, ctx);
      if (unique) {
        nextAttrs.push({ name: "id", value: unique });
      }
      continue;
    }

    if (name === "href" || name === "cite") {
      if (isSafeLinkUrl(rawVal)) {
        nextAttrs.push({ name, value: rawVal.trim() });
      } else {
        ctx.diagnostics.push({
          code: "HTML_UNSAFE_URL_BLOCKED",
          severity: "warning",
          message: `已拦截不安全链接协议（${tag}[${name}]）`,
          tag,
          ...(ctx.scopeId ? { scopeId: ctx.scopeId } : {})
        });
      }
      continue;
    }

    if (name === "src") {
      const resolved = resolveImageUrl(rawVal, ctx.imageSourceMap);
      if (isSafeMediaUrl(resolved)) {
        nextAttrs.push({ name: "src", value: resolved });
      } else {
        ctx.diagnostics.push({
          code: "HTML_UNSAFE_URL_BLOCKED",
          severity: "warning",
          message: `已拦截不安全媒体地址（${tag}[src]）`,
          tag,
          ...(ctx.scopeId ? { scopeId: ctx.scopeId } : {})
        });
      }
      continue;
    }

    if (name === "align") {
      const normalized = rawVal.trim().toLowerCase();
      if (ALLOWED_ALIGN_VALUES.has(normalized)) {
        alignValue = normalized;
        nextAttrs.push({ name: "align", value: normalized });
      }
      continue;
    }

    if (name === "valign") {
      const normalized = rawVal.trim().toLowerCase();
      if (ALLOWED_VALIGN_VALUES.has(normalized)) {
        nextAttrs.push({ name: "valign", value: normalized });
      }
      continue;
    }

    if ((name === "width" || name === "height") && !ctx.inSvg) {
      const cleanDim = sanitizeDimensionAttr(rawVal);
      if (cleanDim) {
        nextAttrs.push({ name, value: cleanDim });
      }
      continue;
    }

    if (name === "colspan" || name === "rowspan") {
      const num = Number.parseInt(rawVal.trim(), 10);
      if (Number.isInteger(num) && num >= 1 && num <= 200) {
        nextAttrs.push({ name, value: String(num) });
      }
      continue;
    }

    if (name === "data-align") {
      const normalized = rawVal.trim().toLowerCase();
      if (ALLOWED_ALIGN_VALUES.has(normalized)) {
        nextAttrs.push({ name: "data-align", value: normalized });
      }
      continue;
    }

    if (name === "data-md-docx-html-snapshot") {
      const trimmed = rawVal.trim();
      if (/^docx-html-\d+$/u.test(trimmed)) {
        nextAttrs.push({ name: "data-md-docx-html-snapshot", value: trimmed });
      }
      continue;
    }

    if (name === "data-md-docx-html-alt") {
      const cleaned = rawVal.replace(/[\u0000-\u001f\u007f]+/gu, " ").trim().slice(0, 300);
      if (cleaned) {
        nextAttrs.push({ name: "data-md-docx-html-alt", value: cleaned });
      }
      continue;
    }

    if (name === "target") {
      const normalized = rawVal.trim().toLowerCase();
      if (normalized === "_blank" || normalized === "_self") {
        nextAttrs.push({ name: "target", value: normalized });
      }
      continue;
    }

    // SVG 上下文保留原始驼峰属性名（如 viewBox、preserveAspectRatio、gradientUnits）
    nextAttrs.push({ name: ctx.inSvg ? attr.name : name, value: rawVal });
  }

  // 表格单元格对齐优先级：style="text-align" > HTML align 属性 > 低优先级 data-align
  if ((tag === "td" || tag === "th") && (hasInlineTextAlign || alignValue)) {
    el.attrs = nextAttrs.filter((attr) => attr.name !== "data-align");
  } else {
    el.attrs = nextAttrs;
  }

  // 任务列表 <input> 强制为只读 checkbox，非 checkbox 直接移除属性标记由外层过滤
  if (tag === "input") {
    const typeVal = (getAttr(el, "type") ?? "").toLowerCase();
    if (typeVal === "checkbox") {
      setAttr(el, "type", "checkbox");
      setAttr(el, "disabled", "");
    }
  }

  // 外部链接（含协议相对 //example.com）强制补充 rel="noopener noreferrer"
  if (tag === "a") {
    const href = getAttr(el, "href");
    if (href && /^(?:https?:)?\/\//iu.test(href)) {
      setAttr(el, "rel", "noopener noreferrer");
    }
  }
}

/** 检测容器是否满足 GitHub README 徽章行特征（裁剪双图后 ≥2 枚行内图且无块级子元素） */
function maybeMarkBadgeRow(el: ElementNode, tag: string): void {
  if (!BADGE_CONTAINER_TAGS.has(tag)) {
    return;
  }
  const badgeImgs: ElementNode[] = [];
  for (const child of el.childNodes) {
    if (isText(child)) {
      const compact = child.value.replace(/[\s·|/\\•\-]+/gu, "");
      if (compact.length > 0) {
        return;
      }
      continue;
    }
    if (!isElement(child)) {
      continue;
    }
    const childTag = child.tagName.toLowerCase();
    if (childTag === "img") {
      badgeImgs.push(child);
      continue;
    }
    if (childTag === "a") {
      const meaningfulChildren = child.childNodes.filter(
        (grand) => !(isText(grand) && !grand.value.trim())
      );
      if (
        meaningfulChildren.length === 1 &&
        isElement(meaningfulChildren[0]!) &&
        meaningfulChildren[0]!.tagName.toLowerCase() === "img"
      ) {
        badgeImgs.push(meaningfulChildren[0]!);
        continue;
      }
      return;
    }
    if (BLOCK_LEVEL_TAGS.has(childTag) || childTag === "br") {
      return;
    }
    return;
  }

  if (badgeImgs.length >= 2) {
    addClass(el, "md-html-badge-row");
    for (const img of badgeImgs) {
      setAttr(img, "data-md-inline-media", "badge");
    }
  }
}

/** 剥离 `<h1>`–`<h6>` 开头意外残留的 Markdown 井号标记（防止 `<h1># 标题</h1>` 重复标题） */
function normalizeHeadingLeadingHashes(heading: ElementNode): void {
  const firstChild = heading.childNodes[0];
  if (firstChild && isText(firstChild)) {
    firstChild.value = firstChild.value.replace(/^\s*#{1,6}\s+/u, "");
  }
}

/** 判断文本节点是否可能包含安全行内 Markdown 语法 */
function mightContainInlineMarkdown(text: string): boolean {
  return /(?:\*\*|~~|`[^`\n]+`|\[[^\]]+\]\([^)]+\)|\*[^*\s])/u.test(text);
}

/** 二分判断 `[startOffset, endOffset)` 是否完整落入互不重叠有序 `[start, end)` 区间集合 */
function isSpanWithinRanges(
  ranges: ReadonlyArray<readonly [number, number]>,
  startOffset: number,
  endOffset: number
): boolean {
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const range = ranges[mid]!;
    if (endOffset <= range[0]) {
      hi = mid - 1;
    } else if (startOffset >= range[1]) {
      lo = mid + 1;
    } else {
      return startOffset >= range[0] && endOffset <= range[1];
    }
  }
  return false;
}

/**
 * 递归清洗并规范化子节点数组。
 */
export function normalizeChildNodes(
  nodes: readonly ChildNode[],
  ctx: NormalizeContext,
  depth: number
): ChildNode[] {
  const result: ChildNode[] = [];

  for (const node of nodes) {
    if (node.nodeName === "#comment") {
      continue;
    }

    if (isText(node)) {
      const loc = node.sourceCodeLocation;
      const inAllowedInlineMdRange =
        !ctx.inlineMarkdownRanges ||
        (loc != null &&
          isSpanWithinRanges(ctx.inlineMarkdownRanges, loc.startOffset, loc.endOffset));
      if (
        ctx.renderInlineMarkdown &&
        inAllowedInlineMdRange &&
        !ctx.skipInlineMarkdown &&
        !ctx.inExplicitHtmlBlock &&
        !ctx.inSvg &&
        !ctx.inAnchor &&
        depth > 0 &&
        mightContainInlineMarkdown(node.value)
      ) {
        const rendered = ctx.renderInlineMarkdown(node.value);
        if (rendered && rendered !== node.value) {
          const parsedInline = parse5.parseFragment(rendered);
          const cleanedInline = normalizeChildNodes(
            parsedInline.childNodes,
            { ...ctx, renderInlineMarkdown: undefined, inlineMarkdownRanges: undefined },
            depth + 1
          );
          result.push(...cleanedInline);
          continue;
        }
      }
      result.push(createText(node.value));
      continue;
    }

    if (!isElement(node)) {
      continue;
    }

    let current: ElementNode = node;
    let tag = current.tagName.toLowerCase();

    // 1. 超过最大嵌套深度：丢弃外层标签仅展平安全文本/子节点，防止栈溢出 DoS
    if (depth > ctx.policy.maxNestingDepth) {
      ctx.diagnostics.push({
        code: "HTML_MAX_DEPTH_EXCEEDED",
        severity: "warning",
        message: `HTML 嵌套深度超过上限（${ctx.policy.maxNestingDepth}），已展平节点 <${tag}>`,
        tag,
        ...(ctx.scopeId ? { scopeId: ctx.scopeId } : {})
      });
      if (!DROP_CONTENT_FORBIDDEN_TAGS.has(tag)) {
        result.push(...normalizeChildNodes(current.childNodes, ctx, depth + 1));
      }
      continue;
    }

    // 2. 高危标签连同子树彻底清除
    if (DROP_CONTENT_FORBIDDEN_TAGS.has(tag)) {
      ctx.diagnostics.push({
        code: "HTML_TAG_BLOCKED",
        severity: "warning",
        message: `已拦截高危标签 <${tag}>`,
        tag,
        ...(ctx.scopeId ? { scopeId: ctx.scopeId } : {})
      });
      continue;
    }

    // 3. `<style>` 仅在显式 `.md-html-block` 容器内且允许 Scoped CSS 时编译保留
    // （始终经过 compileScopedStyle 全量校验，不信任用户手写的 data-md-html-scoped 属性）
    if (tag === "style") {
      if (ctx.inExplicitHtmlBlock && ctx.policy.allowScopedStyle) {
        const effectiveScopeId = ctx.scopeId ?? ctx.nextScopeId();
        const compiled = compileScopedStyle(getTextContent(current), effectiveScopeId, {
          maxStyleBytes: ctx.policy.maxStyleBytes,
          extraAllowedStyles: ctx.allowlist.extraAllowedStyles,
          diagnostics: ctx.diagnostics
        });
        if (compiled.css) {
          result.push(
            createElement(
              "style",
              [{ name: "data-md-html-scoped", value: effectiveScopeId }],
              [createText(compiled.css)]
            )
          );
        }
      } else {
        ctx.diagnostics.push({
          code: "HTML_STYLE_TAG_BLOCKED",
          severity: "warning",
          message: "正文顶层或非显式 HTML 围栏中禁止使用 <style> 标签，已移除",
          tag: "style",
          ...(ctx.scopeId ? { scopeId: ctx.scopeId } : {})
        });
      }
      continue;
    }

    // 4. `<picture>` 深浅模式择一转换为单一 `<img>`
    if (tag === "picture") {
      const img = convertPictureToImg(current, ctx);
      if (!img) {
        continue;
      }
      current = img;
      tag = "img";
    }

    // 5. `<video>` / `<audio>` 降级为静态语义卡片
    if (tag === "video" || tag === "audio") {
      result.push(convertMediaFallback(current, ctx));
      continue;
    }

    // 6. `<img>` 深浅模式哈希筛选（不匹配当前 colorScheme 时直接裁剪）
    if (tag === "img") {
      const rawSrc = getAttr(current, "src");
      if (!rawSrc || !matchesColorScheme(rawSrc, ctx.policy.colorScheme)) {
        continue;
      }
      // 移除 #gh-*-mode-only 哈希以便最终 URL 干净
      setAttr(current, "src", stripGitHubColorSchemeFragment(rawSrc));
    }

    // 7. 嵌套 `<a>` 自动降级为 `<span>`（防止 HTML5 强制拆散外层锚点）
    if (tag === "a" && ctx.inAnchor) {
      ctx.diagnostics.push({
        code: "NESTED_ANCHOR_UNWRAPPED",
        severity: "warning",
        message: "检测到嵌套 <a> 标签，已将内层链接降级为 <span>",
        tag: "a",
        ...(ctx.scopeId ? { scopeId: ctx.scopeId } : {})
      });
      const innerChildren = normalizeChildNodes(current.childNodes, ctx, depth + 1);
      result.push(createElement("span", [{ name: "class", value: "md-html-unwrapped-link" }], innerChildren));
      continue;
    }

    // 8. 重复嵌套标题（如 `<h1><h1>...</h1></h1>`）展平内层
    if (HEADING_TAGS.has(tag) && ctx.inHeading) {
      result.push(...normalizeChildNodes(current.childNodes, ctx, depth + 1));
      continue;
    }

    // 9. 检查标签是否在白名单内
    const inSvgNow = ctx.inSvg || tag === "svg";
    const isAllowed = inSvgNow
      ? ctx.allowlist.allowedSvgTags.has(tag)
      : ctx.allowlist.allowedTags.has(tag);

    if (!isAllowed) {
      // 非白名单交互/表单/文档元标签直接丢弃其外框，保留无害子文本（form/button 等）
      if (tag === "form" || tag === "base" || tag === "meta" || tag === "link") {
        ctx.diagnostics.push({
          code: "HTML_TAG_BLOCKED",
          severity: "warning",
          message: `已拦截不允许的标签 <${tag}>`,
          tag,
          ...(ctx.scopeId ? { scopeId: ctx.scopeId } : {})
        });
        continue;
      }
      const fallbackChildren = normalizeChildNodes(current.childNodes, ctx, depth + 1);
      result.push(...fallbackChildren);
      continue;
    }

    // 非 checkbox 的 <input> 直接丢弃
    if (tag === "input" && (getAttr(current, "type") ?? "").toLowerCase() !== "checkbox") {
      ctx.diagnostics.push({
        code: "HTML_TAG_BLOCKED",
        severity: "warning",
        message: "仅允许任务列表只读 <input type=\"checkbox\" disabled>，已拦截其他表单输入",
        tag: "input",
        ...(ctx.scopeId ? { scopeId: ctx.scopeId } : {})
      });
      continue;
    }

    // 识别已经由 `markdownItHtml` 生成的显式 `.md-html-block[data-md-html-scope]` 容器
    const blockScopeAttr = getAttr(current, "data-md-html-scope");
    const entersExplicitBlock =
      tag === "div" && hasClass(current, "md-html-block") && Boolean(blockScopeAttr);

    // 若是 `<a>` 标签且原本仅包裹被裁剪掉的 `#gh-*-mode-only` 图片，先清洗子节点再决定是否移除空 `<a>`
    const hadMediaChild =
      tag === "a" &&
      current.childNodes.some(
        (child) =>
          isElement(child) &&
          (child.tagName.toLowerCase() === "img" || child.tagName.toLowerCase() === "picture")
      );

    sanitizeElementAttributes(current, tag, { ...ctx, inSvg: inSvgNow });

    // `<details>` 打印/PDF 自动展开模式
    if (tag === "details" && ctx.policy.detailsMode === "expand-all") {
      setAttr(current, "open", "");
    }

    const childCtx: NormalizeContext = {
      ...ctx,
      inExplicitHtmlBlock: ctx.inExplicitHtmlBlock || entersExplicitBlock,
      scopeId: entersExplicitBlock ? blockScopeAttr : ctx.scopeId,
      inAnchor: ctx.inAnchor || tag === "a",
      inHeading: ctx.inHeading || HEADING_TAGS.has(tag),
      inSvg: inSvgNow,
      skipInlineMarkdown: ctx.skipInlineMarkdown || SKIP_INLINE_MD_TAGS.has(tag)
    };

    const cleanedChildren = normalizeChildNodes(current.childNodes, childCtx, depth + 1);

    // 裁剪后变成空链接的 `<a><img #gh-dark-mode-only></a>` 一并移除
    if (tag === "a" && hadMediaChild && cleanedChildren.every((c) => isText(c) && !c.value.trim())) {
      continue;
    }

    const outputEl = createElement(tag, current.attrs, cleanedChildren);

    if (HEADING_TAGS.has(tag)) {
      normalizeHeadingLeadingHashes(outputEl);
      // 剔除既无 id 又无任何内容/媒体的空壳标题（如 HTML5 拆分 <h2><h2>...</h2></h2> 留下的空 <h2></h2>）
      const hasId = Boolean(getAttr(outputEl, "id"));
      const hasText = getTextContent(outputEl).trim().length > 0;
      const hasMedia = outputEl.childNodes.some((c) => isElement(c) && c.tagName.toLowerCase() !== "br");
      if (!hasId && !hasText && !hasMedia) {
        continue;
      }
    }

    if (!ctx.inSvg) {
      maybeMarkBadgeRow(outputEl, tag);
    }

    result.push(outputEl);
  }

  return result;
}

/** 将清洗后的根节点数组包装为 `DocumentFragment` 供 `parse5.serialize` 输出 */
export function createFragmentFromNodes(nodes: ChildNode[]): DocumentFragment {
  const fragment: DocumentFragment = {
    nodeName: "#document-fragment",
    childNodes: nodes
  };
  for (const child of nodes) {
    child.parentNode = fragment;
  }
  return fragment;
}
