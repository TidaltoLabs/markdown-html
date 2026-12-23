/**
 * CommonMark 词法围栏保护扫描器与显式 HTML 渲染围栏识别器。
 *
 * 参数解析规则与 `@tidaltolabs/markdown-block-styler` 的 `info-parser` 保持同源：
 * - 提取小写主语言名；
 * - 提取参数串里的 `key=val`、`key="a \"b\""`、`key='a'` 以及布尔标志 `flag`。
 *
 * 严格遵循 `C30`：普通 ```` ```html ````、`xml`、`jsx`、`vue`、`markdown` 等
 * 一律按源代码高亮展示，仅显式声明渲染意图的围栏在 `"explicit"` 模式下触发渲染。
 */
import type { HtmlFencedMode, ParsedHtmlFenceInfo } from "./types.js";

/** CommonMark 代码围栏开启状态 */
export interface CommonMarkFenceState {
  marker: "`" | "~";
  length: number;
  infoString: string;
  langToken: string;
}

/** 始终触发显式 HTML 渲染的围栏主语言标识 */
const EXPLICIT_RENDER_LANGS = new Set(["{=html}", "html-preview", "html-render"]);

/** 判断布尔标志值是否表示显式开启 */
function isTruthyFlag(value: string | true | undefined): boolean {
  if (value === true) {
    return true;
  }
  if (typeof value === "string") {
    return value.toLowerCase() === "true" || value === "1";
  }
  return false;
}

/**
 * 严格按 CommonMark 规范解析代码围栏开界。
 * 反引号围栏的 infoString 中不可再包含反引号，避免把行内代码误判为围栏。
 *
 * @param lineText 单行文本（不含换行符）
 * @returns 若为合法围栏开界则返回状态对象，否则返回 `null`
 */
export function parseFenceOpen(lineText: string): CommonMarkFenceState | null {
  const match = lineText.match(/^[ ]{0,3}(`{3,}|~{3,})(.*)$/u);
  if (!match) {
    return null;
  }
  const markerSequence = match[1] ?? "";
  if (markerSequence.length < 3) {
    return null;
  }
  const marker: "`" | "~" = markerSequence[0] === "~" ? "~" : "`";
  const infoString = (match[2] ?? "").trim();
  if (marker === "`" && infoString.includes("`")) {
    return null;
  }
  const firstSpace = infoString.search(/\s/u);
  const langToken = (firstSpace === -1 ? infoString : infoString.slice(0, firstSpace)).toLowerCase();
  return {
    marker,
    length: markerSequence.length,
    infoString,
    langToken
  };
}

/**
 * 严格按 CommonMark 规范判断当前行是否为激活围栏的闭合行。
 *
 * @param lineText 单行文本（不含换行符）
 * @param fence 当前激活的代码围栏状态
 * @returns 若匹配闭合条件则返回 `true`
 */
export function isFenceClose(
  lineText: string,
  fence: Pick<CommonMarkFenceState, "marker" | "length">
): boolean {
  const match = lineText.match(/^[ ]{0,3}(`{3,}|~{3,})(.*)$/u);
  if (!match) {
    return false;
  }
  const markerSequence = match[1] ?? "";
  const markerChar: "`" | "~" = markerSequence[0] === "~" ? "~" : "`";
  return (
    markerChar === fence.marker &&
    markerSequence.length >= fence.length &&
    !(match[2] ?? "").trim()
  );
}

/**
 * 解析代码围栏 info 字符串并判定其是否为显式 HTML 渲染围栏或普通 HTML 围栏。
 *
 * @param rawInfo `markdown-it` 围栏 token 的 `info` 字符串
 * @returns 结构化围栏元信息
 */
export function parseHtmlFenceInfo(rawInfo: string): ParsedHtmlFenceInfo {
  const info = rawInfo.trim();
  if (!info) {
    return {
      lang: "",
      info: "",
      rawArgs: "",
      flags: {},
      isExplicitHtmlRenderFence: false,
      isPlainHtmlFence: false
    };
  }

  const firstSpaceIdx = info.search(/\s/u);
  const langToken = firstSpaceIdx === -1 ? info : info.slice(0, firstSpaceIdx);
  const lang = langToken.toLowerCase();
  const rawArgs = firstSpaceIdx === -1 ? "" : info.slice(firstSpaceIdx + 1).trim();

  const flags: Record<string, string | true> = {};
  let i = 0;
  const len = rawArgs.length;

  while (i < len) {
    while (i < len && /\s/u.test(rawArgs[i] ?? "")) {
      i += 1;
    }

    let key = "";
    while (i < len && !/[\s=]/u.test(rawArgs[i] ?? "")) {
      key += rawArgs[i] ?? "";
      i += 1;
    }

    if (!key) {
      i += 1;
      continue;
    }

    if (i >= len || rawArgs[i] !== "=") {
      flags[key] = true;
      continue;
    }

    i += 1;
    if (i >= len) {
      flags[key] = "";
      break;
    }

    const quote = rawArgs[i];
    if (quote === '"' || quote === "'") {
      i += 1;
      let val = "";
      while (i < len) {
        const ch = rawArgs[i] ?? "";
        if (ch === "\\" && i + 1 < len) {
          val += rawArgs[i + 1] ?? "";
          i += 2;
          continue;
        }
        if (ch === quote) {
          i += 1;
          break;
        }
        val += ch;
        i += 1;
      }
      flags[key] = val;
    } else {
      let val = "";
      while (i < len && !/\s/u.test(rawArgs[i] ?? "")) {
        val += rawArgs[i] ?? "";
        i += 1;
      }
      flags[key] = val;
    }
  }

  const hasExplicitFlag =
    lang === "html" && (isTruthyFlag(flags.preview) || isTruthyFlag(flags.render));
  const isExplicitHtmlRenderFence = EXPLICIT_RENDER_LANGS.has(lang) || hasExplicitFlag;
  const isPlainHtmlFence = lang === "html" && !isExplicitHtmlRenderFence;

  return {
    lang,
    info,
    rawArgs,
    flags,
    isExplicitHtmlRenderFence,
    isPlainHtmlFence
  };
}

/**
 * 依据 `fencedHtml` 策略判断某围栏是否应作为富样式 HTML 块渲染。
 *
 * @param info 已解析的围栏信息
 * @param mode 当前策略的 `fencedHtml` 模式
 * @returns 返回 `true` 时渲染为 `.md-html-block`，返回 `false` 时透传给代码高亮规则
 */
export function shouldRenderHtmlFence(
  info: ParsedHtmlFenceInfo,
  mode: HtmlFencedMode
): boolean {
  if (mode === "code") {
    return false;
  }
  if (mode === "explicit") {
    return info.isExplicitHtmlRenderFence;
  }
  // mode === "render-all"：允许显式渲染围栏与普通 html 围栏，其余语言（xml/jsx/vue 等）仍保持代码高亮
  return info.isExplicitHtmlRenderFence || info.isPlainHtmlFence;
}
