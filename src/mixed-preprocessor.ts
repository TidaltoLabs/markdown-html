/**
 * Markdown ↔ HTML 双向混合预处理器。
 *
 * 严格遵循 `C30` 与 `C31`：
 * 1. 使用 CommonMark 围栏状态机锁定全部代码围栏（` ``` ` / ` ~~~ `），内部零改动；
 * 2. 跳过 HTML Type 1 不可变标签（`<pre>`、`<code>`、`<style>`、`<script>`、`<textarea>`、`<svg>`）内部；
 * 3. 维护安全块级语义容器栈（`div`/`details`/`summary`/`section`/`article`/`figure`/`figcaption`/`aside`/`header`/`footer`/`center`）：
 *    - 剥离容器层级引入的公共美化缩进（防止 ≥4 空格被 CommonMark 误判为缩进代码块）；
 *    - 在安全容器开标签行（或 `</summary>`）与紧随的 Markdown 块级/段落行之间自动补齐空行，
 *      确保 CommonMark Type 6 干净切分并正常解析内部 Markdown；
 *    - 支持 `markdown="1"` / `markdown="block"` 显式标记；
 * 4. 跳过带 `<!-- ... -->` 的多行注释块。
 */
import { isFenceClose, parseFenceOpen, type CommonMarkFenceState } from "./fence-scanner.js";
import { normalizeHtmlRenderPolicy } from "./policy.js";
import type { PartialHtmlRenderPolicy } from "./types.js";

/** 允许内部混合解析 Markdown 的安全块级语义容器标签集合 */
const SAFE_MIXED_CONTAINERS = new Set([
  "div",
  "details",
  "summary",
  "section",
  "article",
  "figure",
  "figcaption",
  "aside",
  "header",
  "footer",
  "center"
]);

/** 内部内容必须 100% 保持原样、禁止混合预处理的原始标签集合 */
const RAW_OPAQUE_TAGS = new Set([
  "pre",
  "code",
  "style",
  "script",
  "textarea",
  "svg"
]);

/** 识别行首完整开标签（忽略前导空格，不匹配注释/闭合标签/自闭合标签） */
function matchContainerOpenTag(
  line: string
): { tag: string; indent: number; rest: string; selfClosing: boolean } | null {
  const match = line.match(/^([ \t]*)<([a-zA-Z][a-zA-Z0-9-]*)\b([^>]*)>([\s\S]*)$/u);
  if (!match) {
    return null;
  }
  const indentText = match[1] ?? "";
  const tag = (match[2] ?? "").toLowerCase();
  const attrs = match[3] ?? "";
  const rest = match[4] ?? "";
  const selfClosing = /\/\s*$/u.test(attrs);
  return {
    tag,
    indent: indentText.replace(/\t/gu, "  ").length,
    rest,
    selfClosing
  };
}

/** 识别行首闭合标签 */
function matchCloseTag(line: string): { tag: string; rest: string } | null {
  const match = line.match(/^[ \t]*<\/([a-zA-Z][a-zA-Z0-9-]*)\s*>([\s\S]*)$/u);
  if (!match) {
    return null;
  }
  return {
    tag: (match[1] ?? "").toLowerCase(),
    rest: match[2] ?? ""
  };
}

/** 判断行内是否包含某类原始标签的开闭变化 */
function updateRawOpaqueStack(line: string, stack: string[]): void {
  const tagPattern = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)\b[^>]*?(\/?)>/gu;
  let match: RegExpExecArray | null;
  while ((match = tagPattern.exec(line)) !== null) {
    const isClose = match[1] === "/";
    const tag = (match[2] ?? "").toLowerCase();
    const isSelfClose = match[3] === "/";
    if (!RAW_OPAQUE_TAGS.has(tag) || isSelfClose) {
      continue;
    }
    if (!isClose) {
      stack.push(tag);
    } else {
      const idx = stack.lastIndexOf(tag);
      if (idx !== -1) {
        stack.splice(idx, 1);
      }
    }
  }
}

/** 计算行首空白宽度（Tab 折算 2 空格） */
function leadingIndentWidth(line: string): number {
  let width = 0;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === " ") {
      width += 1;
    } else if (ch === "\t") {
      width += 2;
    } else {
      break;
    }
  }
  return width;
}

/** 剥离行首指定宽度的空白（绝不修改非空白内容） */
function dedentLine(line: string, stripWidth: number): string {
  if (stripWidth <= 0) {
    return line;
  }
  let removed = 0;
  let index = 0;
  while (index < line.length && removed < stripWidth) {
    const ch = line[index];
    if (ch === " ") {
      removed += 1;
      index += 1;
    } else if (ch === "\t") {
      removed += 2;
      index += 1;
    } else {
      break;
    }
  }
  return line.slice(index);
}

/** 判断某行是否看起来是 Markdown 块级语法起始（需要与外层 HTML 标签保持空行分隔） */
function looksLikeMarkdownBlockLine(trimmed: string): boolean {
  if (!trimmed) {
    return false;
  }
  return (
    /^#{1,6}(?:\s|$)/u.test(trimmed) ||
    /^(?:[-*+]|\d+[.)])\s+/u.test(trimmed) ||
    /^>\s?/u.test(trimmed) ||
    /^(?:`{3,}|~{3,})/u.test(trimmed) ||
    /^\$\$/u.test(trimmed) ||
    /^(?:[-*_]\s*){3,}$/u.test(trimmed) ||
    /^!\[[^\]]*\]\([^)]*\)/u.test(trimmed) ||
    /^\[[^\]]+\]\([^)]*\)/u.test(trimmed) ||
    /^(?:\*\*|__|~~|`)/u.test(trimmed)
  );
}

/** 判断是否为单行纯标签行（不含正文，如 `<div align="center">` 或 `</div>`） */
function isStandaloneContainerTagLine(trimmed: string, tag: string): boolean {
  const openOnly = new RegExp(`^<${tag}\\b[^>]*>\\s*$`, "iu");
  const closeOnly = new RegExp(`^<\\/${tag}\\s*>\\s*$`, "iu");
  return openOnly.test(trimmed) || closeOnly.test(trimmed);
}

/** 探测单行中是否出现未闭合的 HTML 多行注释 */
function updateCommentState(line: string, inComment: boolean): boolean {
  let cursor = 0;
  let state = inComment;
  while (cursor < line.length) {
    if (!state) {
      const openIdx = line.indexOf("<!--", cursor);
      if (openIdx === -1) {
        break;
      }
      const closeIdx = line.indexOf("-->", openIdx + 4);
      if (closeIdx === -1) {
        state = true;
        break;
      }
      cursor = closeIdx + 3;
    } else {
      const closeIdx = line.indexOf("-->", cursor);
      if (closeIdx === -1) {
        break;
      }
      state = false;
      cursor = closeIdx + 3;
    }
  }
  return state;
}

/** 判断开标签是否包含 `markdown="1"` / `markdown="block"` 属性 */
function hasExplicitMarkdownAttr(line: string): boolean {
  return /\bmarkdown\s*=\s*["']?(?:1|block|true)["']?/iu.test(line);
}

/** 判断开标签是否含 `markdown="span"` 属性（仅行内，不拆块） */
function hasSpanMarkdownAttr(line: string): boolean {
  return /\bmarkdown\s*=\s*["']?span["']?/iu.test(line);
}

/** 容器栈帧 */
interface ContainerFrame {
  tag: string;
  /** 进入该容器时用于剥离美化缩进的宽度 */
  dedentWidth: number;
  /** 容器是否强制开启块级 Markdown 解析 */
  explicitBlock: boolean;
}

/**
 * 预处理包含安全 HTML 块级容器与 Markdown 混排的源码。
 *
 * - 当 `policy.allowMarkdownInHtml === false` 或 `policy.rawHtml === "off"` 时原样返回。
 * - 始终保留原始换行符风格（`\r\n` 统一规范化后再输出或保持 `\n`）。
 *
 * @param markdown 原始 Markdown 文本
 * @param policyInput 可选局部策略覆写
 * @returns 规范化后的 Markdown 文本
 */
export function preprocessMixedHtmlMarkdown(
  markdown: string,
  policyInput?: PartialHtmlRenderPolicy
): string {
  if (!markdown) {
    return markdown;
  }
  const policy = normalizeHtmlRenderPolicy(policyInput);
  if (policy.rawHtml === "off" || !policy.allowMarkdownInHtml) {
    return markdown;
  }
  if (!markdown.includes("<")) {
    return markdown;
  }

  const usesCrlf = markdown.includes("\r\n");
  const lines = markdown.replace(/\r\n/gu, "\n").split("\n");
  const output: string[] = [];

  let activeFence: (CommonMarkFenceState & { dedentWidth: number }) | null = null;
  let inComment = false;
  let inOpenTagAttr = false;
  const rawOpaqueStack: string[] = [];
  const containerStack: ContainerFrame[] = [];

  const pushBlankIfNeeded = () => {
    const prev = output[output.length - 1];
    if (prev !== undefined && prev.trim() !== "") {
      output.push("");
    }
  };

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i] ?? "";

    // 1. 若位于 CommonMark 代码围栏内：顶层零改动透传；安全 HTML 容器内剥离进入围栏时锁定的美化缩进，
    // 确保带 4+ 空格缩进的闭合围栏能正确识别而不吞没后续正文。
    if (activeFence) {
      const fenceLine =
        activeFence.dedentWidth > 0
          ? dedentLine(rawLine, activeFence.dedentWidth)
          : rawLine;
      output.push(fenceLine);
      if (isFenceClose(fenceLine, activeFence)) {
        activeFence = null;
      }
      continue;
    }

    // 2. 若位于 HTML 原始不透明标签（pre/code/style/script/textarea/svg）内，零改动透传
    if (rawOpaqueStack.length > 0) {
      output.push(rawLine);
      updateRawOpaqueStack(rawLine, rawOpaqueStack);
      continue;
    }

    // 3. 若位于 HTML 注释内，零改动透传
    if (inComment) {
      output.push(rawLine);
      inComment = updateCommentState(rawLine, inComment);
      continue;
    }

    // 4. 若位于跨行 HTML 开标签属性内，零改动透传直到遇到 `>`
    if (inOpenTagAttr) {
      output.push(rawLine);
      if (rawLine.includes(">")) {
        inOpenTagAttr = false;
      }
      continue;
    }

    // 5. 若当前行开启代码围栏，在安全容器内先剥离容器缩进再透传围栏状态
    const currentDedent =
      containerStack.length > 0
        ? (containerStack[containerStack.length - 1]?.dedentWidth ?? 0)
        : 0;
    const candidateForFence =
      currentDedent > 0 ? dedentLine(rawLine, currentDedent) : rawLine;
    const fenceOpen = parseFenceOpen(candidateForFence);
    if (fenceOpen) {
      if (containerStack.length > 0) {
        pushBlankIfNeeded();
      }
      output.push(candidateForFence);
      activeFence = { ...fenceOpen, dedentWidth: currentDedent };
      continue;
    }

    const trimmedRaw = rawLine.trim();

    // 空行直接透传
    if (!trimmedRaw) {
      output.push("");
      continue;
    }

    // 检查是否进入多行注释
    if (trimmedRaw.startsWith("<!--")) {
      output.push(currentDedent > 0 ? dedentLine(rawLine, currentDedent) : rawLine);
      inComment = updateCommentState(trimmedRaw, false);
      continue;
    }

    // 6. 检查是否进入原始不透明标签（如 <pre>...</pre>、<style>...</style>）
    const opaqueOpen = trimmedRaw.match(/^<([a-zA-Z][a-zA-Z0-9-]*)\b/u);
    if (opaqueOpen && opaqueOpen[1] && RAW_OPAQUE_TAGS.has(opaqueOpen[1].toLowerCase())) {
      output.push(rawLine);
      updateRawOpaqueStack(rawLine, rawOpaqueStack);
      continue;
    }

    // 7. 特殊处理 `<details><summary>...</summary>` 同行紧跟后续 Markdown 的场景
    const summaryCloseInline = trimmedRaw.match(/^<\/summary>\s*$/iu);
    const isSingleLineSummary = /^<summary\b[^>]*>[\s\S]*<\/summary>\s*$/iu.test(trimmedRaw);
    if (summaryCloseInline || isSingleLineSummary) {
      output.push(dedentLine(rawLine, currentDedent));
      const nextTrimmed = (lines[i + 1] ?? "").trim();
      if (nextTrimmed && nextTrimmed !== "</details>") {
        output.push("");
      }
      // 探查 `<summary>` 闭合后首条非空内容行的美化缩进并更新当前容器栈帧，
      // 防止 `<details><summary>...</summary>\n    - 列表` 被误判为 4 空格缩进代码块。
      const activeFrame = containerStack[containerStack.length - 1];
      if (activeFrame) {
        const parentIndent = leadingIndentWidth(rawLine);
        for (let j = i + 1; j < lines.length; j += 1) {
          const peek = lines[j] ?? "";
          const peekTrimmed = peek.trim();
          if (!peekTrimmed) {
            continue;
          }
          const peekClose = matchCloseTag(peek);
          if (peekClose && peekClose.tag === activeFrame.tag) {
            break;
          }
          const peekIndent = leadingIndentWidth(peek);
          if (peekIndent >= parentIndent + 2) {
            activeFrame.dedentWidth = Math.max(activeFrame.dedentWidth, peekIndent);
          }
          break;
        }
      }
      continue;
    }

    // 8. 检测安全块级语义容器开标签
    const openInfo = matchContainerOpenTag(rawLine);
    if (openInfo && SAFE_MIXED_CONTAINERS.has(openInfo.tag) && !openInfo.selfClosing) {
      const hasCloseSameLine = new RegExp(`</${openInfo.tag}\\s*>`, "iu").test(openInfo.rest);
      const isSpan = hasSpanMarkdownAttr(rawLine);
      const explicitBlock = hasExplicitMarkdownAttr(rawLine) && !isSpan;

      if (hasCloseSameLine) {
        // 单行完整容器（如 `<div align="center">文本</div>`）保持原样，剥离外层公共缩进即可
        const dedented = currentDedent > 0 ? dedentLine(rawLine, currentDedent) : rawLine;
        output.push(dedented);
        continue;
      }

      // 独占行的容器开标签：剥离当前父容器缩进后写入
      const dedentedOpen = currentDedent > 0 ? dedentLine(rawLine, currentDedent) : rawLine;
      if (containerStack.length > 0 && isStandaloneContainerTagLine(trimmedRaw, openInfo.tag)) {
        const prevTrimmed = (output[output.length - 1] ?? "").trim();
        if (prevTrimmed && looksLikeMarkdownBlockLine(prevTrimmed)) {
          pushBlankIfNeeded();
        }
      }
      output.push(dedentedOpen);

      // 探查下一行缩进，仅当容器内部相对外部存在 ≥2 空格美化缩进时记录待剥离宽度
      let childDedent = currentDedent;
      for (let j = i + 1; j < lines.length; j += 1) {
        const peek = lines[j] ?? "";
        const peekTrimmed = peek.trim();
        if (!peekTrimmed) {
          continue;
        }
        const peekClose = matchCloseTag(peek);
        if (peekClose && peekClose.tag === openInfo.tag) {
          break;
        }
        const peekIndent = leadingIndentWidth(peek);
        if (peekIndent >= openInfo.indent + 2) {
          // 剥离容器自身相对外层引入的缩进，避免 ≥4 空格触发 CommonMark 缩进代码块
          childDedent = Math.max(currentDedent, peekIndent);
        }
        break;
      }

      containerStack.push({
        tag: openInfo.tag,
        dedentWidth: childDedent,
        explicitBlock
      });

      // 若下一行紧跟 Markdown 块级语法（或带有显式 markdown="1"/"block"），补空行以结束 CommonMark Type 6
      const nextTrimmed = (lines[i + 1] ?? "").trim();
      const nextIsTag = /^<\/?[a-zA-Z]/u.test(nextTrimmed);
      if (
        nextTrimmed &&
        !isSpan &&
        (explicitBlock || looksLikeMarkdownBlockLine(nextTrimmed)) &&
        !nextIsTag
      ) {
        output.push("");
      }
      continue;
    }

    // 探测跨行未闭合的 HTML 开标签（如 `<div\n  attr="val\n\n...">`）
    if (trimmedRaw.startsWith("<") && !trimmedRaw.startsWith("</") && !trimmedRaw.includes(">")) {
      output.push(rawLine);
      inOpenTagAttr = true;
      continue;
    }

    // 9. 检测安全块级语义容器闭合标签
    const closeInfo = matchCloseTag(rawLine);
    if (closeInfo && SAFE_MIXED_CONTAINERS.has(closeInfo.tag)) {
      const stackIdx = findLastContainerIndex(containerStack, closeInfo.tag);
      if (stackIdx !== -1) {
        const frame = containerStack[stackIdx]!;
        containerStack.splice(stackIdx);

        // 若前一行是 Markdown 块或段落正文（而非空行或纯 HTML 标签），在闭合标签前补空行，
        // 避免闭合标签被误吞进上一段落或列表项。
        const prevLine = output[output.length - 1];
        const prevTrimmed = prevLine?.trim() ?? "";
        if (
          prevTrimmed &&
          (!prevTrimmed.startsWith("<") ||
            looksLikeMarkdownBlockLine(prevTrimmed) ||
            frame.explicitBlock)
        ) {
          pushBlankIfNeeded();
        }
        const parentDedent =
          containerStack.length > 0
            ? (containerStack[containerStack.length - 1]?.dedentWidth ?? 0)
            : 0;
        output.push(dedentLine(rawLine, parentDedent));
        continue;
      }
    }

    // 10. 位于安全容器内的普通行：剥离公共美化缩进，同时检测是否要对 HTML 标签行与相邻 Markdown 块补空行
    if (containerStack.length > 0) {
      const topFrame = containerStack[containerStack.length - 1]!;
      // 若本行是纯 HTML 标签行且与下一行 Markdown 块紧邻，剥离缩进后补空行
      const dedented = dedentLine(rawLine, topFrame.dedentWidth);
      const dedentedTrimmed = dedented.trim();
      output.push(dedented);

      if (dedentedTrimmed.startsWith("<") && !dedentedTrimmed.startsWith("<a ") && !dedentedTrimmed.startsWith("<span")) {
        const nextTrimmed = (lines[i + 1] ?? "").trim();
        if (
          nextTrimmed &&
          !nextTrimmed.startsWith("<") &&
          looksLikeMarkdownBlockLine(nextTrimmed)
        ) {
          output.push("");
        }
      }
      continue;
    }

    output.push(rawLine);
  }

  const result = output.join("\n");
  return usesCrlf ? result.replace(/\n/gu, "\r\n") : result;
}

function findLastContainerIndex(stack: readonly ContainerFrame[], tag: string): number {
  for (let idx = stack.length - 1; idx >= 0; idx -= 1) {
    if (stack[idx]?.tag === tag) {
      return idx;
    }
  }
  return -1;
}
