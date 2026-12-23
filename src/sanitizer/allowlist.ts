/**
 * HTML 标签、属性与 URI 协议安全白名单定义。
 *
 * 严格遵循 `AGENTS.md §6.3` 与 `C33`：
 * - 始终彻底拦截 `<script>`、`<iframe>`、`<object>`、`<embed>`、`<form>`、`<base>`、`<meta>`、`<link>` 等高危标签；
 * - `<input>` 仅放行只读任务列表复选框（`type="checkbox"` 且强制 `disabled=""`）；
 * - 内联 `<svg>` 仅放行静态矢量元素白名单（严禁 `<script>`、`<foreignObject>`、SMIL `<animate*>` 与外部 `href`）。
 */
import type { HtmlSanitizeExtension } from "../types.js";

/** 默认允许的安全 HTML 标签集合 */
export const DEFAULT_ALLOWED_HTML_TAGS: ReadonlySet<string> = new Set([
  // 块级与语义结构
  "address",
  "article",
  "aside",
  "blockquote",
  "br",
  "center",
  "dd",
  "details",
  "div",
  "dl",
  "dt",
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
  "hgroup",
  "hr",
  "li",
  "main",
  "nav",
  "ol",
  "p",
  "pre",
  "section",
  "summary",
  "ul",
  // 行内排版
  "a",
  "abbr",
  "b",
  "bdi",
  "bdo",
  "cite",
  "code",
  "data",
  "del",
  "dfn",
  "em",
  "font",
  "i",
  "ins",
  "kbd",
  "mark",
  "q",
  "rp",
  "rt",
  "ruby",
  "s",
  "samp",
  "small",
  "span",
  "strong",
  "sub",
  "sup",
  "time",
  "u",
  "var",
  "wbr",
  // 表格
  "caption",
  "col",
  "colgroup",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "tr",
  // 媒体（picture/source 在 AST 规整阶段会被裁为单一 img；video/audio 会降级为静态卡片）
  "img",
  "picture",
  "source",
  // 任务列表只读复选框（AST 层强校验 type=checkbox + disabled）
  "input"
]);

/** 默认允许的安全静态 SVG 标签集合 */
export const DEFAULT_ALLOWED_SVG_TAGS: ReadonlySet<string> = new Set([
  "svg",
  "g",
  "path",
  "circle",
  "ellipse",
  "rect",
  "line",
  "polygon",
  "polyline",
  "text",
  "tspan",
  "defs",
  "lineargradient",
  "radialgradient",
  "stop",
  "title",
  "desc"
]);

/** 必须连同其子树内容一并彻底删除的高危标签 */
export const DROP_CONTENT_FORBIDDEN_TAGS: ReadonlySet<string> = new Set([
  "script",
  "iframe",
  "object",
  "embed",
  "applet",
  "noembed",
  "noframes",
  "noscript",
  "template",
  "textarea",
  "title",
  "xmp",
  "plaintext",
  "foreignobject",
  "animate",
  "animatetransform",
  "animatemotion",
  "set"
]);

/** 全局允许的通用安全属性 */
const GLOBAL_ALLOWED_ATTRS: readonly string[] = [
  "class",
  "id",
  "title",
  "lang",
  "dir",
  "role",
  "style",
  "align",
  "valign",
  "hidden"
];

/** 按标签细化的允许属性集合 */
const TAG_ALLOWED_ATTRS: Readonly<Record<string, readonly string[]>> = {
  a: ["href", "name", "target", "rel"],
  abbr: ["title"],
  blockquote: ["cite"],
  col: ["span", "width"],
  colgroup: ["span", "width"],
  data: ["value"],
  del: ["cite", "datetime"],
  details: ["open"],
  div: ["data-md-html-scope", "data-callout", "data-md-docx-html-snapshot", "data-md-docx-html-alt"],
  figure: ["data-echarts-pending", "data-echarts-protocol"],
  font: ["color", "size", "face"],
  img: ["src", "alt", "title", "width", "height", "loading", "decoding", "data-md-inline-media"],
  input: ["type", "checked", "disabled"],
  ins: ["cite", "datetime"],
  li: ["value"],
  ol: ["start", "reversed", "type"],
  pre: ["lang", "hidden"],
  q: ["cite"],
  source: ["media", "srcset", "type"],
  table: ["width", "height", "border", "cellpadding", "cellspacing", "summary"],
  td: ["colspan", "rowspan", "width", "height", "headers", "data-align"],
  th: ["colspan", "rowspan", "scope", "width", "height", "abbr", "headers", "data-align"],
  time: ["datetime"],
  // 静态 SVG 属性
  svg: ["xmlns", "width", "height", "viewbox", "preserveaspectratio", "fill", "stroke", "stroke-width", "role", "aria-label"],
  g: ["transform", "fill", "stroke", "opacity"],
  path: ["d", "fill", "fill-opacity", "fill-rule", "stroke", "stroke-width", "stroke-opacity", "stroke-linecap", "stroke-linejoin", "stroke-dasharray", "transform"],
  circle: ["cx", "cy", "r", "fill", "stroke", "stroke-width", "opacity", "transform"],
  ellipse: ["cx", "cy", "rx", "ry", "fill", "stroke", "stroke-width", "opacity", "transform"],
  rect: ["x", "y", "width", "height", "rx", "ry", "fill", "stroke", "stroke-width", "opacity", "transform"],
  line: ["x1", "y1", "x2", "y2", "stroke", "stroke-width", "stroke-opacity", "stroke-dasharray", "stroke-linecap", "transform"],
  polygon: ["points", "fill", "stroke", "stroke-width", "opacity", "transform"],
  polyline: ["points", "fill", "stroke", "stroke-width", "opacity", "transform"],
  text: ["x", "y", "dx", "dy", "text-anchor", "font-size", "font-family", "font-weight", "fill", "transform"],
  tspan: ["x", "y", "dx", "dy", "fill", "font-weight"],
  lineargradient: ["id", "x1", "y1", "x2", "y2", "gradientunits"],
  radialgradient: ["id", "cx", "cy", "r", "fx", "fy", "gradientunits"],
  stop: ["offset", "stop-color", "stop-opacity"]
};

/** 合并后的运行期白名单对象 */
export interface CompiledSanitizeAllowlist {
  allowedTags: Set<string>;
  allowedSvgTags: Set<string>;
  globalAttrs: Set<string>;
  tagAttrs: Map<string, Set<string>>;
  extraAllowedStyles: Set<string>;
}

/**
 * 合并默认白名单与下游扩展白名单（如 KaTeX / Mermaid / ECharts / block-styler）。
 */
export function buildSanitizeAllowlist(
  extension?: HtmlSanitizeExtension
): CompiledSanitizeAllowlist {
  const allowedTags = new Set(DEFAULT_ALLOWED_HTML_TAGS);
  const allowedSvgTags = new Set(DEFAULT_ALLOWED_SVG_TAGS);
  const globalAttrs = new Set(GLOBAL_ALLOWED_ATTRS);
  const tagAttrs = new Map<string, Set<string>>();

  for (const [tag, attrs] of Object.entries(TAG_ALLOWED_ATTRS)) {
    tagAttrs.set(tag, new Set(attrs));
  }

  const extraAllowedStyles = new Set<string>();
  if (extension?.extraAllowedStyles) {
    for (const prop of extension.extraAllowedStyles) {
      const normalized = prop.trim().toLowerCase();
      if (normalized && !normalized.startsWith("--")) {
        extraAllowedStyles.add(normalized);
      }
    }
  }

  if (extension?.extraAllowedTags) {
    for (const tag of extension.extraAllowedTags) {
      const lower = tag.trim().toLowerCase();
      if (lower && !DROP_CONTENT_FORBIDDEN_TAGS.has(lower) && lower !== "form" && lower !== "base" && lower !== "meta" && lower !== "link") {
        allowedTags.add(lower);
      }
    }
  }

  if (extension?.extraAllowedAttributes) {
    for (const [tag, attrs] of Object.entries(extension.extraAllowedAttributes)) {
      const lowerTag = tag.trim().toLowerCase();
      const target =
        lowerTag === "*"
          ? globalAttrs
          : (() => {
              let set = tagAttrs.get(lowerTag);
              if (!set) {
                set = new Set<string>();
                tagAttrs.set(lowerTag, set);
              }
              return set;
            })();
      for (const attr of attrs) {
        const lowerAttr = attr.trim().toLowerCase();
        // 永远禁止任何扩展白名单放行 on* 事件属性
        if (lowerAttr && !lowerAttr.startsWith("on")) {
          target.add(lowerAttr);
        }
      }
    }
  }

  return {
    allowedTags,
    allowedSvgTags,
    globalAttrs,
    tagAttrs,
    extraAllowedStyles
  };
}

/** 判断属性名是否允许出现在指定标签上（始终放行 `aria-*` 与受限拦截 `on*`） */
export function isAllowedAttribute(
  tagName: string,
  attrName: string,
  allowlist: CompiledSanitizeAllowlist
): boolean {
  const lowerAttr = attrName.toLowerCase();
  if (!lowerAttr || lowerAttr.startsWith("on") || lowerAttr === "srcdoc" || lowerAttr === "formaction") {
    return false;
  }
  if (lowerAttr.startsWith("aria-")) {
    return true;
  }
  if (allowlist.globalAttrs.has(lowerAttr)) {
    return true;
  }
  return allowlist.tagAttrs.get(tagName)?.has(lowerAttr) ?? false;
}

/** 常见协议混淆用 HTML 命名实体映射表 */
const NAMED_URI_ENTITIES: Readonly<Record<string, string>> = {
  colon: ":",
  tab: "\t",
  newline: "\n",
  sol: "/",
  lpar: "(",
  rpar: ")"
};

/** 解码一次 HTML 数字/常见命名实体，供 URI 与 SVG 深度安全审查复用 */
function decodeHtmlEntitiesOnce(raw: string): string {
  return raw
    .replace(/&#x([0-9a-f]+);?/giu, (_m, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    })
    .replace(/&#([0-9]+);?/gu, (_m, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    })
    .replace(/&(colon|tab|newline|sol|lpar|rpar);/giu, (match, name: string) => {
      return NAMED_URI_ENTITIES[name.toLowerCase()] ?? match;
    });
}

/** 解码数字/命名实体并剥离控制字符与空白，防止 `java&tab;script&colon;` 等协议混淆绕过 */
function normalizeUriForSchemeCheck(raw: string): string {
  const decoded = decodeHtmlEntitiesOnce(raw);
  // 移除协议解析器可能忽略的 ASCII 控制字符与空白
  return decoded.replace(/[\u0000-\u0020\u007f]+/gu, "").toLowerCase();
}

/** 校验 `href` / `cite` 等链接属性 URI 安全性 */
export function isSafeLinkUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) {
    return false;
  }
  const normalized = normalizeUriForSchemeCheck(trimmed);
  if (normalized.startsWith("#") || normalized.startsWith("/") || normalized.startsWith("./") || normalized.startsWith("../") || normalized.startsWith("?")) {
    return true;
  }
  const schemeMatch = normalized.match(/^([a-z][a-z0-9+.-]*):/u);
  if (!schemeMatch) {
    return true;
  }
  const scheme = schemeMatch[1] ?? "";
  return scheme === "http" || scheme === "https" || scheme === "mailto" || scheme === "tel";
}

/** 校验内联 `data:image/*` 负载是否安全（SVG 拒绝脚本/事件/foreignObject/外部引用） */
function isSafeDataImageUri(raw: string): boolean {
  const match = raw.trim().match(/^data:image\/(png|jpe?g|gif|webp|avif|svg\+xml)((?:;[^;,]*)*),(.*)$/is);
  if (!match) {
    return false;
  }
  const subtype = (match[1] ?? "").toLowerCase();
  const params = (match[2] ?? "").toLowerCase();
  const payload = match[3] ?? "";
  if (subtype !== "svg+xml") {
    return true;
  }
  let svgText = "";
  try {
    if (/(?:^|;)base64(?:$|;)/u.test(params)) {
      const bin = typeof globalThis.atob === "function"
        ? globalThis.atob(payload.replace(/\s+/gu, ""))
        : Buffer.from(payload.replace(/\s+/gu, ""), "base64").toString("utf8");
      svgText = bin;
    } else {
      svgText = decodeURIComponent(payload);
    }
  } catch {
    return false;
  }
  const decodedEntities = decodeHtmlEntitiesOnce(svgText);
  const withoutComments = decodedEntities.replace(/\/\*[\s\S]*?\*\//gu, "");
  const normalizedCss = withoutComments.replace(
    /\\([0-9a-f]{1,6})[\t\n\f\r ]?/giu,
    (_m, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "";
    }
  ).replace(/\\([^\n\r\f])/gu, "$1");
  const unsafeSvg =
    /<!\s*(?:DOCTYPE|ENTITY)\b|<\s*(?:[a-z0-9_-]+:)?(?:script|foreignobject|iframe|object|embed|applet|meta|base|animate|animatetransform|animatemotion|set)\b|\son[a-z]+\s*=|(?:xlink:)?href\s*=\s*["']?\s*(?:javascript:|vbscript:|file:|ftp:|https?:|\/\/|data:text\/html|data:image\/svg\+xml)|\bsrc\s*=\s*["']?\s*(?:javascript:|vbscript:|file:|ftp:|https?:|\/\/|data:text\/html|data:image\/svg\+xml)|@import\b|url\(\s*["']?\s*(?:https?:|\/\/|javascript:|vbscript:|file:|ftp:|data:image\/svg\+xml)|expression\s*\(/iu;
  return (
    !unsafeSvg.test(svgText) &&
    !unsafeSvg.test(decodedEntities) &&
    !unsafeSvg.test(withoutComments) &&
    !unsafeSvg.test(normalizedCss)
  );
}

/** 校验 `img[src]` / `video[poster]` / `source[srcset]` 资源 URI 安全性 */
export function isSafeMediaUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) {
    return false;
  }
  const normalized = normalizeUriForSchemeCheck(trimmed);
  if (normalized.startsWith("data:")) {
    return isSafeDataImageUri(trimmed);
  }
  if (normalized.startsWith("//")) {
    return true;
  }
  const schemeMatch = normalized.match(/^([a-z][a-z0-9+.-]*):/u);
  if (!schemeMatch) {
    return true;
  }
  const scheme = schemeMatch[1] ?? "";
  return scheme === "http" || scheme === "https";
}

/** 判断 SVG 的 `href`/`xlink:href` 是否为安全的纯片段引用（如 `url(#grad-1)` / `#icon`） */
export function isSafeSvgHref(raw: string): boolean {
  return /^#[A-Za-z0-9_.:-]+$/u.test(raw.trim());
}
