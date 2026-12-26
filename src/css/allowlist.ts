/**
 * 基于 `css-tree` AST 的安全 CSS 属性白名单与声明值校验模块。
 *
 * 通过解析为真实 CSS AST 再逐节点校验，天然免疫注释混淆（`u/*x*\/rl()`）、
 * Unicode 转义（`u\72l()`）与大小写绕过。
 */
import * as csstree from "css-tree";
import type { CssNode, Value, Raw } from "css-tree";
import type { HtmlDiagnostic } from "../types.js";

/** 允许的安全 CSS 属性集合（全部小写） */
export const SAFE_CSS_PROPERTIES: ReadonlySet<string> = new Set([
  // 颜色与背景
  "color",
  "background",
  "background-color",
  "background-image",
  "background-size",
  "background-position",
  "background-repeat",
  "background-clip",
  "opacity",
  // 字体与文本排版
  "font",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "font-variant",
  "font-variant-numeric",
  "line-height",
  "letter-spacing",
  "word-spacing",
  "text-align",
  "text-indent",
  "text-transform",
  "text-decoration",
  "text-decoration-line",
  "text-decoration-color",
  "text-decoration-style",
  "text-decoration-thickness",
  "text-underline-offset",
  "text-overflow",
  "text-shadow",
  "white-space",
  "word-break",
  "overflow-wrap",
  "word-wrap",
  "vertical-align",
  "direction",
  // 盒模型与尺寸
  "display",
  "visibility",
  "box-sizing",
  "width",
  "min-width",
  "max-width",
  "height",
  "min-height",
  "max-height",
  "aspect-ratio",
  "margin",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "margin-inline",
  "margin-block",
  "padding",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "padding-inline",
  "padding-block",
  "overflow",
  "overflow-x",
  "overflow-y",
  // 边框、圆角与阴影
  "border",
  "border-width",
  "border-style",
  "border-color",
  "border-top",
  "border-top-width",
  "border-top-style",
  "border-top-color",
  "border-right",
  "border-right-width",
  "border-right-style",
  "border-right-color",
  "border-bottom",
  "border-bottom-width",
  "border-bottom-style",
  "border-bottom-color",
  "border-left",
  "border-left-width",
  "border-left-style",
  "border-left-color",
  "border-radius",
  "border-top-left-radius",
  "border-top-right-radius",
  "border-bottom-right-radius",
  "border-bottom-left-radius",
  "border-collapse",
  "border-spacing",
  "outline",
  "outline-color",
  "outline-style",
  "outline-width",
  "outline-offset",
  "box-shadow",
  // Flex 与 Grid 布局
  "flex",
  "flex-direction",
  "flex-wrap",
  "flex-flow",
  "flex-grow",
  "flex-shrink",
  "flex-basis",
  "justify-content",
  "justify-items",
  "justify-self",
  "align-items",
  "align-content",
  "align-self",
  "place-items",
  "place-content",
  "place-self",
  "order",
  "gap",
  "row-gap",
  "column-gap",
  "grid",
  "grid-template-columns",
  "grid-template-rows",
  "grid-template-areas",
  "grid-auto-columns",
  "grid-auto-rows",
  "grid-auto-flow",
  "grid-column",
  "grid-column-start",
  "grid-column-end",
  "grid-row",
  "grid-row-start",
  "grid-row-end",
  "grid-area",
  // 表格与列表
  "table-layout",
  "empty-cells",
  "caption-side",
  "list-style",
  "list-style-type",
  "list-style-position",
  // 受限定位与层级（禁止 fixed/sticky/absolute）
  "position",
  "z-index",
  // 分页控制
  "break-inside",
  "break-before",
  "break-after",
  "page-break-inside",
  "page-break-before",
  "page-break-after",
  // 视觉装饰与 SVG
  "object-fit",
  "object-position",
  "transform",
  "transform-origin",
  "fill",
  "fill-opacity",
  "stroke",
  "stroke-width",
  "stroke-opacity",
  "stroke-dasharray",
  "stroke-linecap",
  "stroke-linejoin",
  "cursor",
  "user-select"
]);

/** 严禁出现的危险 CSS 函数名（全部小写） */
const FORBIDDEN_CSS_FUNCTIONS = new Set([
  "url",
  "image",
  "image-set",
  "-webkit-image-set",
  "expression",
  "attr",
  "element",
  "-moz-element",
  "cross-fade",
  "-webkit-cross-fade",
  "paint",
  "src"
]);

/** 允许的梯度函数名（用于 `background-image` 白名单） */
const ALLOWED_GRADIENT_FUNCTIONS = new Set([
  "linear-gradient",
  "radial-gradient",
  "conic-gradient",
  "repeating-linear-gradient",
  "repeating-radial-gradient",
  "repeating-conic-gradient"
]);

/** 安全 `position` 取值集合（拦截 fixed/sticky/absolute 防覆盖外壳与破坏分页） */
const ALLOWED_POSITION_VALUES = new Set(["static", "relative", "inherit", "initial", "unset"]);

/** 危险协议与老旧脚本属性特征 */
const DANGEROUS_VALUE_TOKEN_PATTERN = /\b(?:javascript|vbscript|behavior|-moz-binding|expression)\s*[:(]/iu;

/** 危险 CSS 函数调用特征（用于拦截注释分割或 Unicode 转义混淆后的绕过） */
const DANGEROUS_CSS_FUNCTION_PATTERN =
  /(?:^|[^a-z0-9_-])(?:url|image|image-set|-webkit-image-set|expression|attr|element|-moz-element|cross-fade|-webkit-cross-fade|paint|src)\s*\(/iu;

/** 仅允许安全短标识符作为诊断中的 CSS 属性名回显 */
const SAFE_DIAG_PROPERTY_PATTERN = /^[a-z0-9-]{1,48}$/u;

/** 外部协议特征（任何安全属性取值内均不应出现未授权远程 URL 或 data URI） */
const DANGEROUS_PROTOCOL_PATTERN = /(?:https?:|\/\/|javascript:|vbscript:|data:)/iu;

/** 样式逃逸特征（阻断闭合 `</style>` 标签或 HTML 注释 `<!--` 注入） */
const STYLE_BREAKOUT_PATTERN = /<\/style|<!--/iu;

/** 解码 CSS Unicode 十六进制转义与单字符反斜杠转义（如 `u\72l`、`u\r\l` → `url`） */
export function decodeCssEscapes(raw: string): string {
  return raw
    .replace(/\\([0-9a-fA-F]{1,6})[\t\n\f\r ]?/gu, (_match, hex: string) => {
      const code = Number.parseInt(hex, 16);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) {
        return "";
      }
      return String.fromCodePoint(code);
    })
    .replace(/\\([^\n\r\f])/gu, "$1");
}

/** 构造消除 CSS 注释（置空）与还原转义后的归一化文本，识别 `u\/*x*\/rl()`、`u\72l()`、`data:` 与 `</style` 逃逸 */
export function isObfuscatedDangerousCss(raw: string): boolean {
  if (STYLE_BREAKOUT_PATTERN.test(raw)) {
    return true;
  }
  const withoutCommentsCompact = raw.replace(/\/\*[\s\S]*?\*\//gu, "");
  const withoutCommentsSpaced = raw.replace(/\/\*[\s\S]*?\*\//gu, " ");
  for (const variant of [raw, withoutCommentsCompact, withoutCommentsSpaced]) {
    const decoded = decodeCssEscapes(variant);
    if (
      STYLE_BREAKOUT_PATTERN.test(decoded) ||
      DANGEROUS_VALUE_TOKEN_PATTERN.test(decoded) ||
      DANGEROUS_CSS_FUNCTION_PATTERN.test(decoded) ||
      /@import\b/iu.test(decoded) ||
      DANGEROUS_PROTOCOL_PATTERN.test(decoded)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * 判断 CSS 属性名是否允许通过（支持 CSS 自定义属性豁免禁用与扩展白名单）。
 *
 * @param property 原始属性名
 * @param extraAllowedStyles 可选下游扩展允许的属性名集合
 */
export function isAllowedCssProperty(
  property: string,
  extraAllowedStyles?: ReadonlySet<string>
): boolean {
  const normalized = property.trim().toLowerCase();
  if (!normalized || normalized.startsWith("--")) {
    // 禁止未受控的 CSS 变量注入，防止间接向其他属性传递危险值
    return false;
  }
  return SAFE_CSS_PROPERTIES.has(normalized) || Boolean(extraAllowedStyles?.has(normalized));
}

export interface CssDeclarationValidationResult {
  allowed: boolean;
  diagnostic?: HtmlDiagnostic | undefined;
}

/**
 * 对单条 CSS 声明执行 AST 级安全校验。
 *
 * @param property 规范化的小写属性名
 * @param valueNode `css-tree` 解析得到的值节点
 * @param options 校验上下文（扩展白名单与作用域 ID）
 * @returns 是否放行及可选诊断项
 */
export function validateCssDeclaration(
  property: string,
  valueNode: Value | Raw,
  options?: {
    extraAllowedStyles?: ReadonlySet<string> | undefined;
    scopeId?: string | undefined;
  }
): CssDeclarationValidationResult {
  const prop = property.trim().toLowerCase();
  const scopeId = options?.scopeId;

  if (!isAllowedCssProperty(prop, options?.extraAllowedStyles)) {
    if (prop.startsWith("--")) {
      return {
        allowed: false,
        diagnostic: {
          code: "CSS_PROPERTY_BLOCKED",
          severity: "warning",
          message: "已拦截不允许的 CSS 自定义属性（--*）",
          property: "--*",
          ...(scopeId ? { scopeId } : {})
        }
      };
    }
    const safeProp = SAFE_DIAG_PROPERTY_PATTERN.test(prop) ? prop : undefined;
    return {
      allowed: false,
      diagnostic: {
        code: "CSS_PROPERTY_BLOCKED",
        severity: "warning",
        message: "已拦截不在安全白名单内的 CSS 属性",
        ...(safeProp ? { property: safeProp } : {}),
        ...(scopeId ? { scopeId } : {})
      }
    };
  }

  let blockedReason: string | null = null;
  let blockedCode = "CSS_VALUE_BLOCKED";

  csstree.walk(valueNode as CssNode, (node) => {
    if (blockedReason) {
      return;
    }
    if (node.type === "Url") {
      blockedReason = "已拦截 CSS 中的 url() 外部或内联资源引用";
      blockedCode = "CSS_URL_BLOCKED";
      return;
    }
    if (node.type === "Function") {
      const fnName = decodeCssEscapes(node.name).toLowerCase();
      if (FORBIDDEN_CSS_FUNCTIONS.has(fnName)) {
        blockedReason = "已拦截危险 CSS 函数声明";
        blockedCode = "CSS_FUNCTION_BLOCKED";
        return;
      }
    }
    if (node.type === "Raw") {
      const rawText = node.value;
      if (DANGEROUS_VALUE_TOKEN_PATTERN.test(rawText) || /url\s*\(|@import/iu.test(rawText)) {
        blockedReason = "已拦截不安全的 CSS 声明值";
        blockedCode = "CSS_VALUE_BLOCKED";
        return;
      }
    }
  });

  if (blockedReason) {
    return {
      allowed: false,
      diagnostic: {
        code: blockedCode,
        severity: "warning",
        message: blockedReason,
        property: prop,
        ...(scopeId ? { scopeId } : {})
      }
    };
  }

  const serializedValue = csstree.generate(valueNode as CssNode).trim();
  if (!serializedValue) {
    return { allowed: false };
  }

  if (
    DANGEROUS_VALUE_TOKEN_PATTERN.test(serializedValue) ||
    isObfuscatedDangerousCss(serializedValue)
  ) {
    return {
      allowed: false,
      diagnostic: {
        code: "CSS_URL_BLOCKED",
        severity: "warning",
        message: "已拦截包含 url()、外部协议或混淆表达式的 CSS 声明",
        property: prop,
        ...(scopeId ? { scopeId } : {})
      }
    };
  }

  // `position` 仅放行 static/relative，拦截 fixed/sticky/absolute
  if (prop === "position") {
    const normalizedPos = serializedValue.toLowerCase();
    if (!ALLOWED_POSITION_VALUES.has(normalizedPos)) {
      return {
        allowed: false,
        diagnostic: {
          code: "CSS_POSITION_BLOCKED",
          severity: "warning",
          message: "已拦截不允许的 position 定位方式（仅允许 static/relative）",
          property: prop,
          ...(scopeId ? { scopeId } : {})
        }
      };
    }
  }

  // `z-index` 限制在安全区间 [-10, 100]，防止遮挡工作台弹层或浮窗
  if (prop === "z-index") {
    const lower = serializedValue.toLowerCase();
    if (lower !== "auto" && lower !== "inherit" && lower !== "initial" && lower !== "unset") {
      if (!/^-?\d+$/u.test(lower)) {
        return {
          allowed: false,
          diagnostic: {
            code: "CSS_ZINDEX_BLOCKED",
            severity: "warning",
            message: "已拦截无效或越界的 z-index 声明（允许范围 -10 至 100）",
            property: prop,
            ...(scopeId ? { scopeId } : {})
          }
        };
      }
      const num = Number.parseInt(lower, 10);
      if (num < -10 || num > 100) {
        return {
          allowed: false,
          diagnostic: {
            code: "CSS_ZINDEX_BLOCKED",
            severity: "warning",
            message: "已拦截无效或越界的 z-index 声明（允许范围 -10 至 100）",
            property: prop,
            ...(scopeId ? { scopeId } : {})
          }
        };
      }
    }
  }

  // `background-image` 仅放行 none 与安全梯度函数（已前置拦截 url()）
  if (prop === "background-image") {
    const lower = serializedValue.toLowerCase();
    if (lower !== "none" && lower !== "inherit" && lower !== "initial" && lower !== "unset") {
      let hasAllowedGradient = false;
      let hasUnknownTopFn = false;
      if (valueNode.type === "Value") {
        valueNode.children.forEach((child) => {
          if (child.type === "Function") {
            const decodedName = decodeCssEscapes(child.name).toLowerCase();
            if (ALLOWED_GRADIENT_FUNCTIONS.has(decodedName)) {
              hasAllowedGradient = true;
            } else {
              hasUnknownTopFn = true;
            }
          }
        });
      }
      if (!hasAllowedGradient || hasUnknownTopFn) {
        return {
          allowed: false,
          diagnostic: {
            code: "CSS_BACKGROUND_IMAGE_BLOCKED",
            severity: "warning",
            message: "已拦截不允许的 background-image 声明（仅允许 none 或安全 CSS 渐变函数）",
            property: prop,
            ...(scopeId ? { scopeId } : {})
          }
        };
      }
    }
  }

  return { allowed: true };
}
