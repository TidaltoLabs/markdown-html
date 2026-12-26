/**
 * AST 级 Scoped `<style>` 编译器（严禁使用 Shadow DOM，遵循 `C32`）。
 *
 * 将显式渲染围栏内部的 `<style>` 经过 `css-tree` 解析、危险 @规则拦截、
 * 声明安全校验（含 `!important` 剥离）与选择器前缀重写，限定在
 * `.md-html-block[data-md-html-scope="${scopeId}"]` 容器内。
 */
import * as csstree from "css-tree";
import type { Atrule, CssNode, Rule, Selector, SelectorList } from "css-tree";
import type { HtmlDiagnostic } from "../types.js";
import { isObfuscatedDangerousCss, validateCssDeclaration } from "./allowlist.js";

/** 阻止 Scoped `<style>` 序列化结果包含闭合标签或 HTML 注释逃逸 */
const STYLE_BREAKOUT_PATTERN = /<\/style|<!--/iu;

/** 允许的安全 @规则（仅递归改写内部规则，保留媒体/特性查询） */
const ALLOWED_ATRULES = new Set(["media", "supports"]);

/** 需要替换为作用域根容器自身的选择器头 */
const ROOT_SELECTOR_NAMES = new Set(["html", "body", ":root", ":host"]);

export interface CompileScopedStyleOptions {
  /** 单块样式最大允许字节数（UTF-8） */
  maxStyleBytes?: number | undefined;
  /** 下游扩展允许的额外 CSS 属性集合 */
  extraAllowedStyles?: ReadonlySet<string> | undefined;
  /** 诊断输出数组 */
  diagnostics?: HtmlDiagnostic[] | undefined;
}

export interface CompileScopedStyleResult {
  /** 编译后的作用域化 CSS 字符串（无有效规则时为空串） */
  css: string;
  /** 编译产生的诊断项 */
  diagnostics: HtmlDiagnostic[];
}

function getUtf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

/** 构造与 `csstree.generate()` 格式完全一致的高特异性作用域根选择器前缀（兼容 Paged.js 第 2..N 页） */
export function buildScopePrefix(scopeId: string): string {
  const safeId = scopeId.replace(/[^A-Za-z0-9_-]/gu, "");
  return `:is(#write,[data-md-html-root],[data-paging-document],[data-id="write"]) .md-html-block[data-md-html-scope="${safeId}"]`;
}

/** 归一化选择器空白以便严格判断幂等前缀（兼容 csstree 紧凑序列化） */
function normalizeSelectorForPrefixCheck(selector: string): string {
  return selector.replace(/\s*,\s*/gu, ",").replace(/\s+/gu, " ").trim();
}

/** 判断单个复合选择器首部是否已含当前作用域前缀或指向 html/body/:root/:host */
function rewriteSingleSelector(selector: Selector, scopePrefix: string): string {
  const raw = csstree.generate(selector).trim();
  if (!raw) {
    return "";
  }

  const normalizedRaw = normalizeSelectorForPrefixCheck(raw);
  const normalizedPrefix = normalizeSelectorForPrefixCheck(scopePrefix);

  // 幂等保护：已携带相同作用域前缀时不再重复叠加前缀（声明块仍继续全量安全校验）
  if (
    normalizedRaw === normalizedPrefix ||
    normalizedRaw.startsWith(`${normalizedPrefix} `) ||
    normalizedRaw.startsWith(`${normalizedPrefix}>`) ||
    normalizedRaw.startsWith(`${normalizedPrefix}.`) ||
    normalizedRaw.startsWith(`${normalizedPrefix}:`) ||
    normalizedRaw.startsWith(`${normalizedPrefix}[`)
  ) {
    return normalizedRaw;
  }

  // 循环剥离开头连续的 html/body/:root/:host 及其中间空白或子代组合符（如 `html > body .card`、`html body .card`、`:root body .card`）
  let rest = raw;
  let matchedRoot = false;
  while (true) {
    const headMatch = rest.match(/^(:root|:host|html|body)(?=$|[\s>+~.:#[])/iu);
    if (!headMatch || !headMatch[1] || !ROOT_SELECTOR_NAMES.has(headMatch[1].toLowerCase())) {
      break;
    }
    matchedRoot = true;
    const afterHead = rest.slice(headMatch[1].length);
    const nextRootJoin = afterHead.match(/^(?:\s*>\s*|\s+)(?=(?::root|:host|html|body)(?=$|[\s>+~.:#[]))/iu);
    if (nextRootJoin) {
      rest = afterHead.slice(nextRootJoin[0].length);
      continue;
    }
    rest = afterHead;
    break;
  }
  if (matchedRoot) {
    return `${scopePrefix}${rest}`;
  }

  // 对包含 `>` / `+` / `~` 开头等非法或无上下文选择器做保守拼接
  return `${scopePrefix} ${raw}`;
}

/** 重写整条 Rule 的 SelectorList（拒绝无法解析的 Raw 畸形选择器防绕过） */
function rewriteSelectorPrelude(
  prelude: CssNode,
  scopePrefix: string,
  scopeId: string,
  diagnostics: HtmlDiagnostic[]
): string | null {
  if (prelude.type === "SelectorList") {
    const rewritten: string[] = [];
    (prelude as SelectorList).children.forEach((child) => {
      if (child.type === "Selector") {
        const next = rewriteSingleSelector(child, scopePrefix);
        if (next && !STYLE_BREAKOUT_PATTERN.test(next)) {
          rewritten.push(next);
        } else if (next && STYLE_BREAKOUT_PATTERN.test(next)) {
          diagnostics.push({
            code: "CSS_STYLE_BREAKOUT_BLOCKED",
            severity: "warning",
            message: "已拦截包含 </style 或 <!-- 逃逸序列的 CSS 选择器",
            scopeId
          });
        }
      }
    });
    return rewritten.length > 0 ? rewritten.join(", ") : null;
  }

  // 严格拒绝无法被 css-tree 解析的 Raw 选择器，杜绝畸形选择器拼接逃逸
  if (prelude.type === "Raw") {
    diagnostics.push({
      code: "CSS_SELECTOR_BLOCKED",
      severity: "warning",
      message: "已拦截无法安全解析的畸形 CSS 选择器",
      scopeId
    });
    return null;
  }

  return null;
}

/** 校验并顺序保真重建单条 Rule 的声明块 */
function compileRule(
  rule: Rule,
  scopePrefix: string,
  scopeId: string,
  options: CompileScopedStyleOptions,
  diagnostics: HtmlDiagnostic[]
): string | null {
  const selectorText = rewriteSelectorPrelude(rule.prelude, scopePrefix, scopeId, diagnostics);
  if (!selectorText) {
    return null;
  }

  const ordered: Array<{ property: string; value: string }> = [];
  rule.block.children.forEach((node) => {
    if (node.type !== "Declaration") {
      return;
    }
    const prop = node.property.trim().toLowerCase();
    if (node.important) {
      diagnostics.push({
        code: "CSS_IMPORTANT_STRIPPED",
        severity: "info",
        message: `已剥离 Scoped 样式 ${prop} 的 !important 声明`,
        property: prop,
        scopeId
      });
    }

    const validation = validateCssDeclaration(prop, node.value, {
      extraAllowedStyles: options.extraAllowedStyles,
      scopeId
    });
    if (!validation.allowed) {
      if (validation.diagnostic) {
        diagnostics.push(validation.diagnostic);
      }
      return;
    }

    const serializedValue = csstree.generate(node.value).trim();
    if (!serializedValue) {
      return;
    }
    const existingIdx = ordered.findIndex((item) => item.property === prop);
    if (existingIdx !== -1) {
      ordered.splice(existingIdx, 1);
    }
    ordered.push({ property: prop, value: serializedValue });
  });

  if (ordered.length === 0) {
    return null;
  }
  const declarationsText = ordered.map((d) => `${d.property}: ${d.value}`).join("; ");
  const finalRule = `${selectorText} { ${declarationsText}; }`;
  if (STYLE_BREAKOUT_PATTERN.test(finalRule)) {
    diagnostics.push({
      code: "CSS_STYLE_BREAKOUT_BLOCKED",
      severity: "warning",
      message: "已拦截包含 </style 或 <!-- 逃逸序列的 CSS 规则",
      scopeId
    });
    return null;
  }
  return finalRule;
}

/** 递归编译 stylesheet / @media / @supports 内的规则节点列表 */
function compileNodeList(
  children: csstree.List<CssNode>,
  scopePrefix: string,
  scopeId: string,
  options: CompileScopedStyleOptions,
  diagnostics: HtmlDiagnostic[]
): string[] {
  const output: string[] = [];

  children.forEach((node) => {
    if (node.type === "Rule") {
      const compiled = compileRule(node, scopePrefix, scopeId, options, diagnostics);
      if (compiled) {
        output.push(compiled);
      }
      return;
    }

    if (node.type === "Atrule") {
      const atrule = node as Atrule;
      const name = atrule.name.toLowerCase();
      if (!ALLOWED_ATRULES.has(name)) {
        const safeName = /^[a-z-]{1,32}$/u.test(name) ? `@${name}` : "CSS @规则";
        diagnostics.push({
          code: "CSS_ATRULE_BLOCKED",
          severity: "warning",
          message: `已拦截不允许的 ${safeName}`,
          scopeId
        });
        return;
      }

      if (!atrule.block) {
        return;
      }

      const preludeText = atrule.prelude ? csstree.generate(atrule.prelude).trim() : "";
      // 阻断 @media / @supports 前导表达式中可能隐藏的 url()、注释/转义混淆与标签逃逸
      if (STYLE_BREAKOUT_PATTERN.test(preludeText) || isObfuscatedDangerousCss(preludeText)) {
        diagnostics.push({
          code: STYLE_BREAKOUT_PATTERN.test(preludeText)
            ? "CSS_STYLE_BREAKOUT_BLOCKED"
            : "CSS_ATRULE_BLOCKED",
          severity: "warning",
          message: `已拦截含不安全前导表达式的 @${name} 规则`,
          scopeId
        });
        return;
      }

      const innerRules = compileNodeList(
        atrule.block.children,
        scopePrefix,
        scopeId,
        options,
        diagnostics
      );
      if (innerRules.length > 0) {
        const atruleText = `@${name} ${preludeText} { ${innerRules.join(" ")} }`;
        if (STYLE_BREAKOUT_PATTERN.test(atruleText)) {
          diagnostics.push({
            code: "CSS_STYLE_BREAKOUT_BLOCKED",
            severity: "warning",
            message: `已拦截包含逃逸序列的 @${name} 规则`,
            scopeId
          });
        } else {
          output.push(atruleText);
        }
      }
    }
  });

  return output;
}

/**
 * 将显式 HTML 围栏内的 `<style>` 文本编译为安全的作用域化 CSS。
 *
 * @param rawCss 原始 `<style>` 内容
 * @param scopeId 当前围栏的作用域标识（如 `"hb-1"`）
 * @param options 编译限制与扩展白名单
 * @returns 编译后的 Scoped CSS 与诊断列表
 */
export function compileScopedStyle(
  rawCss: string,
  scopeId: string,
  options: CompileScopedStyleOptions = {}
): CompileScopedStyleResult {
  const diagnostics: HtmlDiagnostic[] = [];
  const maxBytes = options.maxStyleBytes ?? 64 * 1024;
  const trimmed = rawCss.trim();

  if (!trimmed) {
    return { css: "", diagnostics };
  }

  const byteSize = getUtf8ByteLength(trimmed);
  if (byteSize > maxBytes) {
    const diag: HtmlDiagnostic = {
      code: "CSS_STYLE_TOO_LARGE",
      severity: "warning",
      message: `Scoped <style> 体积（${byteSize} 字节）超过限制（${maxBytes} 字节），已丢弃`,
      scopeId
    };
    diagnostics.push(diag);
    options.diagnostics?.push(diag);
    return { css: "", diagnostics };
  }

  let ast: csstree.CssNode;
  try {
    ast = csstree.parse(trimmed, {
      context: "stylesheet",
      parseValue: true
    });
  } catch {
    const diag: HtmlDiagnostic = {
      code: "CSS_PARSE_ERROR",
      severity: "warning",
      message: "Scoped <style> 语法无法解析，已安全丢弃",
      scopeId
    };
    diagnostics.push(diag);
    options.diagnostics?.push(diag);
    return { css: "", diagnostics };
  }

  if (ast.type !== "StyleSheet") {
    return { css: "", diagnostics };
  }

  const scopePrefix = buildScopePrefix(scopeId);
  const rules = compileNodeList(ast.children, scopePrefix, scopeId, options, diagnostics);
  const safeRules = rules.filter((rule) => {
    if (STYLE_BREAKOUT_PATTERN.test(rule)) {
      diagnostics.push({
        code: "CSS_STYLE_BREAKOUT_BLOCKED",
        severity: "warning",
        message: "最终输出防线拦截到 </style 或 <!-- 逃逸序列",
        scopeId
      });
      return false;
    }
    return true;
  });

  if (options.diagnostics && diagnostics.length > 0) {
    options.diagnostics.push(...diagnostics);
  }

  return {
    css: safeRules.join("\n"),
    diagnostics
  };
}
