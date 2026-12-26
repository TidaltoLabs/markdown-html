/**
 * `markdown-it` 安全 HTML 插件与高层渲染入口。
 *
 * 严格遵循 `C30`：
 * - 普通 ```` ```html ````、`xml`、`jsx`、`vue`、`markdown` 等围栏 100% 透传给前序代码高亮规则；
 * - 仅 `shouldRenderHtmlFence` 为真时接管围栏，输出 `<div class="md-html-block" data-md-html-scope="hb-N">...</div>`；
 * - 严格保留并接力 `prevRule`，保证插件顺序无关与安全回退。
 */
import type MarkdownIt from "markdown-it";
import {
  cjkEmphasisPlugin,
  getRegisteredCjkEmphasisDefault
} from "./cjk-emphasis.js";
import { parseHtmlFenceInfo, shouldRenderHtmlFence } from "./fence-scanner.js";
import { preprocessMixedHtmlMarkdown } from "./mixed-preprocessor.js";
import { normalizeHtmlRenderPolicy } from "./policy.js";
import { sanitizeHtmlFragment } from "./sanitizer/index.js";
import type {
  HtmlDiagnostic,
  HtmlSanitizeExtension,
  MarkdownItHtmlOptions,
  PartialHtmlRenderPolicy,
  RenderMarkdownWithHtmlResult
} from "./types.js";

/** 每次 `md.render(src, env)` 可覆盖的运行时环境变量（保障缓存实例多请求隔离） */
interface HtmlPluginRenderEnv {
  htmlDiagnostics?: HtmlDiagnostic[] | undefined;
  htmlPolicy?: PartialHtmlRenderPolicy | undefined;
  htmlExtension?: HtmlSanitizeExtension | undefined;
  imageSourceMap?: ReadonlyMap<string, string> | undefined;
  __mdHtmlBlockSeq?: number | undefined;
}

/**
 * 为 `markdown-it` 实例安装安全 HTML 与显式 HTML 渲染围栏插件。
 *
 * @param md 目标 `markdown-it` 实例
 * @param options HTML 渲染策略与扩展白名单
 */
export function markdownItHtml(
  md: MarkdownIt,
  options: MarkdownItHtmlOptions = {}
): void {
  const defaultPolicy = normalizeHtmlRenderPolicy(options.policy);

  // 根据默认策略同步更新 markdown-it 的 raw HTML 开关并幂等安装 CJK 强调修复规则
  md.set({ html: defaultPolicy.rawHtml === "safe" });
  cjkEmphasisPlugin(md, { enabled: defaultPolicy.fixCjkEmphasis });

  const prevFenceRule = md.renderer.rules.fence?.bind(md.renderer.rules);
  let fallbackBlockCounter = 0;

  md.renderer.rules.fence = (tokens, idx, renderOptions, env, self) => {
    const token = tokens[idx];
    if (!token) {
      return "";
    }

    const envObj = (env && typeof env === "object" ? env : undefined) as HtmlPluginRenderEnv | undefined;
    const activePolicy = envObj?.htmlPolicy
      ? normalizeHtmlRenderPolicy({ ...defaultPolicy, ...envObj.htmlPolicy })
      : defaultPolicy;

    const fenceInfo = parseHtmlFenceInfo(token.info ?? "");
    if (!shouldRenderHtmlFence(fenceInfo, activePolicy.fencedHtml)) {
      return prevFenceRule
        ? prevFenceRule(tokens, idx, renderOptions, env, self)
        : self.renderToken(tokens, idx, renderOptions);
    }

    let blockSeq: number;
    if (envObj) {
      blockSeq = (envObj.__mdHtmlBlockSeq ?? 0) + 1;
      envObj.__mdHtmlBlockSeq = blockSeq;
    } else {
      fallbackBlockCounter += 1;
      blockSeq = fallbackBlockCounter;
    }
    const scopeId = `hb-${blockSeq}`;
    const blockDiagnostics: HtmlDiagnostic[] = [];

    const sanitized = sanitizeHtmlFragment(token.content, {
      policy: activePolicy,
      extension: envObj?.htmlExtension ?? options.extension,
      imageSourceMap: envObj?.imageSourceMap ?? options.imageSourceMap,
      inExplicitHtmlBlock: true,
      scopeId,
      diagnostics: blockDiagnostics
    });

    if (blockDiagnostics.length > 0) {
      envObj?.htmlDiagnostics?.push(...blockDiagnostics);
      options.onDiagnostics?.(blockDiagnostics);
    }

    return `<div class="md-html-block" data-md-html-scope="${scopeId}">${sanitized.html}</div>\n`;
  };
}

/**
 * 高层一体化安全渲染入口：依次执行混合预处理 → `markdown-it` 渲染 → `parse5` 全局平衡清洗与语义规整。
 *
 * @param markdown 原始 Markdown 文本
 * @param md 已安装 `markdownItHtml`（或普通配置）的 `markdown-it` 实例
 * @param options 策略、扩展白名单与图片资源映射
 * @param externalEnv 可选外部渲染环境（将保留宿主的 warnings 等字段并注入 HTML 隔离字段）
 * @returns 安全 HTML、中间预处理 Markdown 与全链路诊断清单
 */
export function renderMarkdownWithHtml(
  markdown: string,
  md: MarkdownIt,
  options: MarkdownItHtmlOptions = {},
  externalEnv?: Record<string, unknown>
): RenderMarkdownWithHtmlResult {
  const registeredCjkDefault = getRegisteredCjkEmphasisDefault(md);
  if (registeredCjkDefault === undefined) {
    cjkEmphasisPlugin(md, { enabled: options.policy?.fixCjkEmphasis ?? true });
  }
  const policy = normalizeHtmlRenderPolicy({
    ...(registeredCjkDefault !== undefined ? { fixCjkEmphasis: registeredCjkDefault } : {}),
    ...options.policy
  });
  const preprocessedMarkdown = preprocessMixedHtmlMarkdown(markdown, policy);
  const diagnostics: HtmlDiagnostic[] = [];
  const existingDiagnostics = Array.isArray(externalEnv?.htmlDiagnostics)
    ? (externalEnv.htmlDiagnostics as HtmlDiagnostic[])
    : undefined;
  const env: Record<string, unknown> & HtmlPluginRenderEnv = {
    ...(externalEnv ?? {}),
    htmlDiagnostics: existingDiagnostics ?? diagnostics,
    htmlPolicy: policy,
    htmlExtension: options.extension,
    imageSourceMap: options.imageSourceMap,
    __mdHtmlBlockSeq: 0
  };

  // 若启用安全原生 HTML，直接通过 markdown-it 渲染后再经统一 parse5 树清洗与平衡封口
  const renderedRaw = md.render(preprocessedMarkdown, env);
  const mergedDiagnostics = env.htmlDiagnostics ?? diagnostics;

  if (policy.rawHtml === "off" && policy.fencedHtml === "code") {
    return {
      html: renderedRaw,
      preprocessedMarkdown,
      diagnostics: mergedDiagnostics
    };
  }

  const sanitized = sanitizeHtmlFragment(renderedRaw, {
    policy,
    extension: options.extension,
    imageSourceMap: options.imageSourceMap,
    diagnostics: mergedDiagnostics,
    renderInlineMarkdown:
      policy.allowMarkdownInHtml && policy.rawHtml === "safe"
        ? (text) =>
            // 传入纯净隔离的 inlineEnv，避免 @mdit/plugin-footnote 等 core rule 读取主渲染 env 重复输出脚注区
            md.renderInline(text, {
              htmlPolicy: policy,
              htmlExtension: options.extension,
              imageSourceMap: options.imageSourceMap
            })
        : undefined
  });

  if (mergedDiagnostics.length > 0 && options.onDiagnostics) {
    options.onDiagnostics(mergedDiagnostics);
  }

  return {
    html: sanitized.html,
    preprocessedMarkdown,
    diagnostics: mergedDiagnostics
  };
}
