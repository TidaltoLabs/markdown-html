/**
 * CommonMark §6.2 CJK 强调定界符修复插件（零不可见字符注入、严格 O(n) 线性复杂度）。
 *
 * 解决中文全角标点紧接圈码/数字/CJK 汉字时闭合 `**` 或 `*` 被原生 CommonMark 判定为
 * 非 right-flanking 导致加粗/斜体失效的问题（如 `**建议关注优先级：**① 重点人群`、
 * `**提示：**1. 建议复查`、`**结论（2025年）：**超重率下降`、`*备注：*①`）。
 *
 * 安全边界：
 * - 零运行时依赖（不直接 import `markdown-it` 内部文件，兼容可选 peer）；
 * - 仅处理 `*`（0x2A），不触碰 `_`（0x5F）以免误伤下划线标识符；
 * - 围栏代码块、缩进代码块与行内反引号由 markdown-it 词法阶段天然隔离；
 * - 额外内置三道 O(n) 按需缓存护栏：行内数学公式 `$...$` / `$$...$$`、
 *   HTML 标签属性值内部、以及带协议头的裸 URL 内部绝不放宽。
 */
import type MarkdownIt from "markdown-it";
import type StateInline from "markdown-it/lib/rules_inline/state_inline.mjs";

/** `cjkEmphasisPlugin` 配置项 */
export interface CjkEmphasisPluginOptions {
  /** 是否默认开启 CJK 强调定界符修复（默认 `true`） */
  enabled?: boolean | undefined;
}

interface PluginInstanceConfig {
  defaultEnabled: boolean;
}

interface CjkEmphasisEnv {
  cjkEmphasis?: boolean | undefined;
  htmlPolicy?: { fixCjkEmphasis?: boolean | undefined } | undefined;
}

const EMPTY_RANGES: ReadonlyArray<readonly [number, number]> = [];
const INSTANCE_CONFIGS = new WeakMap<MarkdownIt, PluginInstanceConfig>();
const MATH_RANGE_CACHE = new WeakMap<StateInline, ReadonlyArray<readonly [number, number]>>();
const HTML_TAG_RANGE_CACHE = new WeakMap<StateInline, ReadonlyArray<readonly [number, number]>>();

/** 判断 Unicode 码点是否为空白字符（对齐 CommonMark Zs 与 ASCII 空白） */
function isWhiteSpaceCode(code: number): boolean {
  if (code >= 0x2000 && code <= 0x200a) {
    return true;
  }
  return (
    code === 0x09 ||
    code === 0x0a ||
    code === 0x0b ||
    code === 0x0c ||
    code === 0x0d ||
    code === 0x20 ||
    code === 0xa0 ||
    code === 0x1680 ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x3000
  );
}

/** 判断 Unicode 码点是否为 CommonMark ASCII 标点 */
function isAsciiPunctCode(code: number): boolean {
  return (
    (code >= 0x21 && code <= 0x2f) ||
    (code >= 0x3a && code <= 0x40) ||
    (code >= 0x5b && code <= 0x60) ||
    (code >= 0x7b && code <= 0x7e)
  );
}

/**
 * 判断 Unicode 码点是否为 CJK/全角标点与常用中文单位符号（排除 `U+3000` 全角空格与 ASCII 标点）。
 *
 * @param code Unicode 码点
 * @returns 命中 CJK 强调标点集合时返回 `true`
 */
export function isCjkEmphasisPunctuation(code: number): boolean {
  return (
    // CJK 符号与标点（U+3001..U+303F，排除 U+3000 全角空格）与片假名中点
    (code >= 0x3001 && code <= 0x303f) ||
    code === 0x30fb ||
    // 中文常用通用标点（· — – ‘ ’ “ ” … • ‰ 等）与度/摄氏/华氏符号
    code === 0x00b0 ||
    code === 0x00b7 ||
    (code >= 0x2010 && code <= 0x2027) ||
    (code >= 0x2030 && code <= 0x203e) ||
    code === 0x2103 ||
    code === 0x2109 ||
    // 竖排/兼容/小号标点
    (code >= 0xfe10 && code <= 0xfe1f) ||
    (code >= 0xfe30 && code <= 0xfe6f) ||
    // 全角标点与货币/区间符号（含 ：；，。！？（）【】～￥ 等）
    (code >= 0xff01 && code <= 0xff0f) ||
    (code >= 0xff1a && code <= 0xff20) ||
    (code >= 0xff3b && code <= 0xff40) ||
    (code >= 0xff5b && code <= 0xff65) ||
    (code >= 0xffe0 && code <= 0xffee)
  );
}

/** 判断 Unicode 码点是否为 CJK 汉字/假名/韩文或带圈数字/序号字符 */
function isCjkOrCircledChar(code: number): boolean {
  return (
    (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0x3400 && code <= 0x4dbf) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0x3040 && code <= 0x30ff) ||
    (code >= 0xac00 && code <= 0xd7af) ||
    (code >= 0x2460 && code <= 0x24ff) ||
    (code >= 0x3220 && code <= 0x32ff)
  );
}

/** 读取 `start` 之前一个完整 Unicode 码点（行首视为 `0x20`，安全处理 UTF-16 代理对） */
function readPrevCodePoint(src: string, start: number): number {
  if (start === 0) {
    return 0x20;
  }
  const low = src.charCodeAt(start - 1);
  if ((low & 0xfc00) === 0xdc00 && start >= 2) {
    const high = src.charCodeAt(start - 2);
    if ((high & 0xfc00) === 0xd800) {
      return 0x10000 + ((high - 0xd800) << 10) + (low - 0xdc00);
    }
    return 0xfffd;
  }
  if ((low & 0xf800) === 0xd800) {
    return 0xfffd;
  }
  return low;
}

/** 读取 `pos` 处一个完整 Unicode 码点（行尾视为 `0x20`，安全处理 UTF-16 代理对） */
function readNextCodePoint(src: string, pos: number, posMax: number): number {
  if (pos >= posMax) {
    return 0x20;
  }
  const high = src.charCodeAt(pos);
  if ((high & 0xfc00) === 0xd800 && pos + 1 < posMax) {
    const low = src.charCodeAt(pos + 1);
    if ((low & 0xfc00) === 0xdc00) {
      return 0x10000 + ((high - 0xd800) << 10) + (low - 0xdc00);
    }
    return 0xfffd;
  }
  if ((high & 0xf800) === 0xd800) {
    return 0xfffd;
  }
  return high;
}

/** 二分判断索引是否落入互不重叠的 `[start, end)` 区间列表 */
function isInRanges(ranges: ReadonlyArray<readonly [number, number]>, pos: number): boolean {
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const range = ranges[mid]!;
    if (pos < range[0]) {
      hi = mid - 1;
    } else if (pos >= range[1]) {
      lo = mid + 1;
    } else {
      return true;
    }
  }
  return false;
}

/** 单趟 O(n) 扫描行内 `$...$` 与 `$$...$$` 数学区间（跳过转义与反引号跨度） */
function scanInlineMathRanges(src: string, max: number): Array<readonly [number, number]> {
  const ranges: Array<readonly [number, number]> = [];
  let i = 0;
  while (i < max) {
    const code = src.charCodeAt(i);
    if (code === 0x5c /* \ */) {
      i += 2;
      continue;
    }
    if (code === 0x60 /* ` */) {
      let tickLen = 1;
      while (i + tickLen < max && src.charCodeAt(i + tickLen) === 0x60) {
        tickLen += 1;
      }
      let j = i + tickLen;
      let closed = false;
      while (j < max) {
        if (src.charCodeAt(j) === 0x60) {
          let run = 1;
          while (j + run < max && src.charCodeAt(j + run) === 0x60) {
            run += 1;
          }
          if (run === tickLen) {
            i = j + run;
            closed = true;
            break;
          }
          j += run;
          continue;
        }
        j += 1;
      }
      if (!closed) {
        i += tickLen;
      }
      continue;
    }
    if (code !== 0x24 /* $ */) {
      i += 1;
      continue;
    }
    const isDouble = i + 1 < max && src.charCodeAt(i + 1) === 0x24;
    if (isDouble) {
      let j = i + 2;
      let found = -1;
      while (j + 1 < max) {
        if (src.charCodeAt(j) === 0x5c) {
          j += 2;
          continue;
        }
        if (src.charCodeAt(j) === 0x24 && src.charCodeAt(j + 1) === 0x24) {
          found = j;
          break;
        }
        j += 1;
      }
      if (found !== -1) {
        ranges.push([i, found + 2]);
        i = found + 2;
        continue;
      }
      i += 2;
      continue;
    }
    // 单 `$` 遵循 TeX 边界规则：开界后非空白，闭界前非空白且闭界后非 ASCII 数字
    if (i + 1 >= max || isWhiteSpaceCode(src.charCodeAt(i + 1))) {
      i += 1;
      continue;
    }
    let j = i + 1;
    let found = -1;
    while (j < max) {
      const c = src.charCodeAt(j);
      if (c === 0x5c) {
        j += 2;
        continue;
      }
      if (c === 0x24) {
        const prevIsWs = isWhiteSpaceCode(src.charCodeAt(j - 1));
        const nextIsDigit =
          j + 1 < max && src.charCodeAt(j + 1) >= 0x30 && src.charCodeAt(j + 1) <= 0x39;
        const nextIsDollar = j + 1 < max && src.charCodeAt(j + 1) === 0x24;
        if (!prevIsWs && !nextIsDigit && !nextIsDollar) {
          found = j;
          break;
        }
      }
      j += 1;
    }
    if (found !== -1) {
      ranges.push([i, found + 1]);
      i = found + 1;
      continue;
    }
    i += 1;
  }
  return ranges;
}

function isInsideInlineMath(state: StateInline, pos: number): boolean {
  let ranges = MATH_RANGE_CACHE.get(state);
  if (!ranges) {
    ranges = state.src.includes("$")
      ? scanInlineMathRanges(state.src, state.posMax)
      : EMPTY_RANGES;
    MATH_RANGE_CACHE.set(state, ranges);
  }
  return ranges.length > 0 && isInRanges(ranges, pos);
}

/** 单趟 O(n) 扫描 `<tag ...>` 区间（跳过引号属性值内的 `>`） */
function scanHtmlTagRanges(src: string, max: number): Array<readonly [number, number]> {
  const ranges: Array<readonly [number, number]> = [];
  let i = 0;
  while (i < max) {
    if (src.charCodeAt(i) !== 0x3c /* < */) {
      i += 1;
      continue;
    }
    let namePos = i + 1;
    if (namePos < max && src.charCodeAt(namePos) === 0x2f /* / */) {
      namePos += 1;
    }
    const first = namePos < max ? src.charCodeAt(namePos) : 0;
    const isAsciiLetter =
      (first >= 0x41 && first <= 0x5a) || (first >= 0x61 && first <= 0x7a);
    if (!isAsciiLetter) {
      i += 1;
      continue;
    }
    let j = namePos + 1;
    let quote = 0;
    let closedAt = -1;
    while (j < max) {
      const ch = src.charCodeAt(j);
      if (quote !== 0) {
        if (ch === quote) {
          quote = 0;
        }
      } else if (ch === 0x22 /* " */ || ch === 0x27 /* ' */) {
        quote = ch;
      } else if (ch === 0x3e /* > */) {
        closedAt = j;
        break;
      }
      j += 1;
    }
    if (closedAt !== -1) {
      ranges.push([i, closedAt + 1]);
      i = closedAt + 1;
      continue;
    }
    i += 1;
  }
  return ranges;
}

function isInsideHtmlTag(state: StateInline, pos: number): boolean {
  let ranges = HTML_TAG_RANGE_CACHE.get(state);
  if (!ranges) {
    ranges = state.src.includes("<")
      ? scanHtmlTagRanges(state.src, state.posMax)
      : EMPTY_RANGES;
    HTML_TAG_RANGE_CACHE.set(state, ranges);
  }
  return ranges.length > 0 && isInRanges(ranges, pos);
}

/** 从 `start` 向前扫描当前连续非空白段，若在 `start` 前含协议头则视为裸 URL 内部 */
function isInsideBareUrl(src: string, start: number): boolean {
  let segStart = start;
  while (segStart > 0) {
    const ch = src.charCodeAt(segStart - 1);
    if (
      isWhiteSpaceCode(ch) ||
      ch === 0x3c /* < */ ||
      ch === 0x3e /* > */ ||
      ch === 0x22 /* " */ ||
      ch === 0x27 /* ' */ ||
      ch === 0x28 /* ( */ ||
      ch === 0x29 /* ) */ ||
      ch === 0x5b /* [ */ ||
      ch === 0x5d /* ] */
    ) {
      break;
    }
    segStart -= 1;
  }
  if (segStart === start) {
    return false;
  }
  const lowerPrefix = src.slice(segStart, start).toLowerCase();
  return (
    lowerPrefix.includes("http://") ||
    lowerPrefix.includes("https://") ||
    lowerPrefix.includes("ftp://")
  );
}

/** 查询当前 `MarkdownIt` 实例上已注册的 `cjkEmphasisPlugin` 默认开关（未注册返回 `undefined`） */
export function getRegisteredCjkEmphasisDefault(md: MarkdownIt): boolean | undefined {
  return INSTANCE_CONFIGS.get(md)?.defaultEnabled;
}

/**
 * 为 `markdown-it` 实例安装 CommonMark §6.2 CJK 强调修复插件（幂等安装）。
 *
 * 运行时开关优先级：`env.cjkEmphasis` > `env.htmlPolicy.fixCjkEmphasis` > `options.enabled`（默认 `true`）。
 *
 * @param md 目标 `markdown-it` 实例
 * @param options 可选默认开关配置
 */
export function cjkEmphasisPlugin(
  md: MarkdownIt,
  options: CjkEmphasisPluginOptions = {}
): void {
  const defaultEnabled = options.enabled ?? true;
  const existing = INSTANCE_CONFIGS.get(md);
  if (existing) {
    existing.defaultEnabled = defaultEnabled;
    return;
  }

  const config: PluginInstanceConfig = { defaultEnabled };
  INSTANCE_CONFIGS.set(md, config);

  md.inline.ruler.before("emphasis", "cjk_emphasis", (state: StateInline, silent: boolean) => {
    if (silent) {
      return false;
    }
    const start = state.pos;
    if (state.src.charCodeAt(start) !== 0x2a /* * */) {
      return false;
    }

    const envObj =
      state.env && typeof state.env === "object" ? (state.env as CjkEmphasisEnv) : undefined;
    const activeEnabled =
      typeof envObj?.cjkEmphasis === "boolean"
        ? envObj.cjkEmphasis
        : typeof envObj?.htmlPolicy?.fixCjkEmphasis === "boolean"
          ? envObj.htmlPolicy.fixCjkEmphasis
          : config.defaultEnabled;
    if (!activeEnabled) {
      return false;
    }

    const scanned = state.scanDelims(start, true);
    if (scanned.can_open && scanned.can_close) {
      return false;
    }

    const lastChar = readPrevCodePoint(state.src, start);
    const nextChar = readNextCodePoint(state.src, start + scanned.length, state.posMax);

    const shouldRelaxClose =
      !scanned.can_close &&
      !isWhiteSpaceCode(nextChar) &&
      (isCjkEmphasisPunctuation(lastChar) ||
        (isAsciiPunctCode(lastChar) && isCjkOrCircledChar(nextChar)));
    const shouldRelaxOpen =
      !scanned.can_open &&
      !isWhiteSpaceCode(lastChar) &&
      (isCjkEmphasisPunctuation(nextChar) ||
        (isAsciiPunctCode(nextChar) && isCjkOrCircledChar(lastChar)));

    if (!shouldRelaxClose && !shouldRelaxOpen) {
      return false;
    }

    if (
      isInsideInlineMath(state, start) ||
      isInsideHtmlTag(state, start) ||
      isInsideBareUrl(state.src, start)
    ) {
      return false;
    }

    const canOpen = scanned.can_open || shouldRelaxOpen;
    const canClose = scanned.can_close || shouldRelaxClose;
    for (let i = 0; i < scanned.length; i += 1) {
      const token = state.push("text", "", 0);
      token.content = "*";
      state.delimiters.push({
        marker: 0x2a,
        length: scanned.length,
        token: state.tokens.length - 1,
        end: -1,
        open: canOpen,
        close: canClose
      });
    }

    state.pos += scanned.length;
    return true;
  });
}

/** `cjkEmphasisPlugin` 的语义化别名，与 `markdownItHtml` 命名风格保持一致 */
export const markdownItCjkEmphasis = cjkEmphasisPlugin;
