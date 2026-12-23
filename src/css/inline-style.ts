/**
 * 内联 `style` 属性安全清洗与顺序保真合并器。
 *
 * 严格遵循 `C32` 合并语义：
 * 1. 按原始声明顺序遍历 `css-tree` AST，不丢进无序 Map 乱序重排，
 *    确保 `padding-left: 20px; padding: 10px` 与反序语义 100% 忠实浏览器 Cascade；
 * 2. 同名精确属性重复声明时取最后一条**合法**声明（Last-Valid-Wins），
 *    若后声明非法被剔除，保留前一条合法值；
 * 3. 统一剥离 `!important` 标志并记录诊断。
 */
import * as csstree from "css-tree";
import type { HtmlDiagnostic } from "../types.js";
import { validateCssDeclaration } from "./allowlist.js";

/** 有序 CSS 声明条目 */
export interface OrderedCssDeclaration {
  property: string;
  value: string;
}

export interface SanitizeInlineStyleOptions {
  /** 下游扩展允许的额外 CSS 属性集合 */
  extraAllowedStyles?: ReadonlySet<string> | undefined;
  /** 诊断输出数组 */
  diagnostics?: HtmlDiagnostic[] | undefined;
  /** 关联的作用域 ID */
  scopeId?: string | undefined;
}

/**
 * 解析并安全清洗内联 `style` 字符串，返回有序合法声明数组。
 *
 * @param rawStyle 原始 `style` 属性值
 * @param options 清洗配置与诊断收集器
 * @returns 合法有序声明列表
 */
export function parseAndSanitizeInlineDeclarations(
  rawStyle: string,
  options?: SanitizeInlineStyleOptions
): OrderedCssDeclaration[] {
  const trimmed = rawStyle.trim();
  if (!trimmed) {
    return [];
  }

  let ast: csstree.CssNode;
  try {
    ast = csstree.parse(trimmed, {
      context: "declarationList",
      parseValue: true
    });
  } catch {
    options?.diagnostics?.push({
      code: "CSS_PARSE_ERROR",
      severity: "warning",
      message: "内联 style 语法无法解析，已安全丢弃",
      ...(options?.scopeId ? { scopeId: options.scopeId } : {})
    });
    return [];
  }

  if (ast.type !== "DeclarationList") {
    return [];
  }

  const ordered: OrderedCssDeclaration[] = [];

  ast.children.forEach((node) => {
    if (node.type !== "Declaration") {
      return;
    }

    const prop = node.property.trim().toLowerCase();
    if (node.important) {
      options?.diagnostics?.push({
        code: "CSS_IMPORTANT_STRIPPED",
        severity: "info",
        message: `已剥离内联样式 ${prop} 的 !important 声明`,
        property: prop,
        ...(options?.scopeId ? { scopeId: options.scopeId } : {})
      });
    }

    const validation = validateCssDeclaration(prop, node.value, {
      extraAllowedStyles: options?.extraAllowedStyles,
      scopeId: options?.scopeId
    });
    if (!validation.allowed) {
      if (validation.diagnostic) {
        options?.diagnostics?.push(validation.diagnostic);
      }
      // 后声明非法时不覆盖前一条同属性的合法值
      return;
    }

    const serializedValue = csstree.generate(node.value).trim();
    if (!serializedValue) {
      return;
    }

    // 同一精确属性重复出现时：移除旧项并将新合法项追加到有序列表末尾，
    // 既实现 Last-Valid-Wins，又保持与其它简写/长写声明的相对先后顺序。
    const existingIdx = ordered.findIndex((item) => item.property === prop);
    if (existingIdx !== -1) {
      ordered.splice(existingIdx, 1);
    }
    ordered.push({ property: prop, value: serializedValue });
  });

  return ordered;
}

/** 将有序声明列表序列化为标准 CSS 字符串 */
export function serializeCssDeclarations(declarations: readonly OrderedCssDeclaration[]): string {
  return declarations.map((item) => `${item.property}: ${item.value}`).join("; ");
}

/**
 * 清洗 HTML 元素的内联 `style` 属性值。
 *
 * @param rawStyle 原始 `style` 字符串
 * @param options 清洗配置与诊断收集器
 * @returns 安全规范化后的 `style` 字符串（全部被剔除时返回空串）
 */
export function sanitizeInlineStyle(
  rawStyle: string,
  options?: SanitizeInlineStyleOptions
): string {
  const ordered = parseAndSanitizeInlineDeclarations(rawStyle, options);
  return serializeCssDeclarations(ordered);
}

/**
 * 将低优先级的默认声明与高优先级的用户内联样式合并（用户显式样式永远胜出）。
 *
 * @param defaults 低优先级默认声明（例如表现属性映射的兜底值）
 * @param userStyle 用户编写的原始内联 `style`
 * @param options 清洗配置与诊断收集器
 * @returns 合并并清洗后的内联样式字符串
 */
export function mergeInlineStyleWithDefaults(
  defaults: Readonly<Record<string, string>>,
  userStyle: string | undefined,
  options?: SanitizeInlineStyleOptions
): string {
  const defaultEntries = Object.entries(defaults)
    .filter(([, value]) => Boolean(value && value.trim()))
    .map(([property, value]) => `${property}: ${value}`)
    .join("; ");
  const combined = [defaultEntries, userStyle ?? ""].filter(Boolean).join("; ");
  if (!combined) {
    return "";
  }
  return sanitizeInlineStyle(combined, options);
}
