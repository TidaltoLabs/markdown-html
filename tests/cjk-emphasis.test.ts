import MarkdownIt from "markdown-it";
import { describe, expect, it } from "vitest";
import {
  cjkEmphasisPlugin,
  isCjkEmphasisPunctuation,
  markdownItCjkEmphasis,
  markdownItHtml,
  renderMarkdownWithHtml
} from "../src/index.js";

describe("CommonMark §6.2 CJK 强调修复插件（cjkEmphasisPlugin）", () => {
  it("导出别名与标点识别边界准确（排除全角空格与 ASCII 标点）", () => {
    expect(markdownItCjkEmphasis).toBe(cjkEmphasisPlugin);
    expect(isCjkEmphasisPunctuation("：".codePointAt(0)!)).toBe(true);
    expect(isCjkEmphasisPunctuation("；".codePointAt(0)!)).toBe(true);
    expect(isCjkEmphasisPunctuation("，".codePointAt(0)!)).toBe(true);
    expect(isCjkEmphasisPunctuation("。".codePointAt(0)!)).toBe(true);
    expect(isCjkEmphasisPunctuation("！".codePointAt(0)!)).toBe(true);
    expect(isCjkEmphasisPunctuation("？".codePointAt(0)!)).toBe(true);
    expect(isCjkEmphasisPunctuation("、".codePointAt(0)!)).toBe(true);
    expect(isCjkEmphasisPunctuation("）".codePointAt(0)!)).toBe(true);
    expect(isCjkEmphasisPunctuation("】".codePointAt(0)!)).toBe(true);
    expect(isCjkEmphasisPunctuation("》".codePointAt(0)!)).toBe(true);
    expect(isCjkEmphasisPunctuation("」".codePointAt(0)!)).toBe(true);
    expect(isCjkEmphasisPunctuation("』".codePointAt(0)!)).toBe(true);
    expect(isCjkEmphasisPunctuation("℃".codePointAt(0)!)).toBe(true);
    // 排除全角空格 U+3000、普通空格与 ASCII 标点
    expect(isCjkEmphasisPunctuation(0x3000)).toBe(false);
    expect(isCjkEmphasisPunctuation(0x20)).toBe(false);
    expect(isCjkEmphasisPunctuation(":".codePointAt(0)!)).toBe(false);
    expect(isCjkEmphasisPunctuation("!".codePointAt(0)!)).toBe(false);
  });

  it("正例：中文全角标点紧接圈码/数字/汉字/括号强调与流式半闭合", () => {
    const md = new MarkdownIt({ html: true }).use(markdownItHtml);

    const cases: Array<[string, string]> = [
      ["**建议关注优先级：**① 重点人群", "<p><strong>建议关注优先级：</strong>① 重点人群</p>"],
      ["**提示：**1. 建议复查", "<p><strong>提示：</strong>1. 建议复查</p>"],
      ["**结论（2025年）：**超重率下降", "<p><strong>结论（2025年）：</strong>超重率下降</p>"],
      ["*备注：*①", "<p><em>备注：</em>①</p>"],
      ["**指标（口径）：**数值", "<p><strong>指标（口径）：</strong>数值</p>"],
      ["结论**（测试）**①", "<p>结论<strong>（测试）</strong>①</p>"],
      ["***重点：***①", "<p><em><strong>重点：</strong></em>①</p>"],
      ["**链接：**https://example.com", "<p><strong>链接：</strong>https://example.com</p>"],
      ["**建议关注：", "<p>**建议关注：</p>"],
      ["1 < 2 且 **结论：**达标", "<p>1 &lt; 2 且 <strong>结论：</strong>达标</p>"]
    ];

    for (const [input, expected] of cases) {
      const { html } = renderMarkdownWithHtml(input, md);
      expect(html.trim()).toBe(expected);
      expect(html).not.toContain("\u200b");
    }

    // 嵌套安全 HTML 容器内行内 Markdown 补全同样生效
    const nested = renderMarkdownWithHtml(
      '<div class="note">\n**提示：**① 嵌套内容\n</div>',
      md
    );
    expect(nested.html).toContain("<strong>提示：</strong>① 嵌套内容");
    expect(nested.html).not.toContain("\u200b");

    // 对比对照：纯 ASCII 标点紧接中文/圈码也能正确闭合
    expect(renderMarkdownWithHtml("**Note:**①", md).html.trim()).toBe(
      "<p><strong>Note:</strong>①</p>"
    );
    // 代理对汉字（CJK 扩展区）与 Emoji 紧邻不崩溃
    expect(renderMarkdownWithHtml("**补充：**😀说明", md).html).toContain(
      "<strong>补充：</strong>😀说明"
    );
  });

  it("负例：围栏代码、行内反引号、显式 html preview、HTML 属性、数学公式、密码与 URL 严禁误改", () => {
    const md = new MarkdownIt({ html: true }).use(markdownItHtml);

    // 1. 围栏代码块
    const mdFence = renderMarkdownWithHtml("```md\n**标题：**①\n```", md);
    expect(mdFence.html).toContain("**标题：**①");
    expect(mdFence.html).not.toContain("<strong>");

    // 2. 行内反引号
    const inlineCode = renderMarkdownWithHtml("`**标题：**①`", md);
    expect(inlineCode.html).toContain("<code>**标题：**①</code>");
    expect(inlineCode.html).not.toContain("<strong>");

    // 3. 显式 html preview 围栏内原文
    const htmlPreview = renderMarkdownWithHtml(
      "```html preview\n<p>**标题：**①</p>\n```",
      md
    );
    expect(htmlPreview.html).toContain("<p>**标题：**①</p>");
    expect(htmlPreview.html).not.toContain("<strong>");

    // 4. HTML 属性值（html: true 与 html: false 双态）
    const attrHtmlOn = renderMarkdownWithHtml('<span title="**a：**1">文本</span>', md);
    expect(attrHtmlOn.html).toContain('title="**a：**1"');
    expect(attrHtmlOn.html).not.toContain("<strong>");

    const mdNoHtml = new MarkdownIt({ html: false }).use(cjkEmphasisPlugin);
    const attrHtmlOff = mdNoHtml.render('<span title="**a：**1">文本</span>');
    expect(attrHtmlOff).toContain("**a：**1");
    expect(attrHtmlOff).not.toContain("<strong>");

    // 4.1 精确回归：breaks: true / false 双模式下转义语法与多行块级 $$ 公式不得被二次渲染或注入重复 <br><br>
    for (const breaks of [true, false]) {
      const mdDual = new MarkdownIt({ breaks, html: false });
      mdDual.use(cjkEmphasisPlugin, { enabled: true });
      mdDual.use(markdownItHtml, {
        policy: {
          rawHtml: "safe",
          fencedHtml: "explicit",
          allowMarkdownInHtml: true,
          fixCjkEmphasis: true
        }
      });
      expect(renderMarkdownWithHtml(String.raw`\*\*提示：\*\*1. 转义`, mdDual).html).toBe(
        "<p>**提示：**1. 转义</p>\n"
      );
      expect(renderMarkdownWithHtml(String.raw`\*斜体转义\*`, mdDual).html).toBe(
        "<p>*斜体转义*</p>\n"
      );
      expect(renderMarkdownWithHtml(String.raw`\*\*hello\*\*`, mdDual).html).toBe(
        "<p>**hello**</p>\n"
      );
      expect(renderMarkdownWithHtml(String.raw`\`code\``, mdDual).html).toBe(
        "<p>`code`</p>\n"
      );
      expect(
        renderMarkdownWithHtml(String.raw`\[非链接\](https://example.com)`, mdDual).html
      ).toBe("<p>[非链接](https://example.com)</p>\n");
      expect(renderMarkdownWithHtml("$$\na**b：**1\n$$", mdDual).html).toBe(
        breaks ? "<p>$$<br>\na**b：**1<br>\n$$</p>\n" : "<p>$$\na**b：**1\n$$</p>\n"
      );
    }

    // 5. 行内数学公式 $...$ 与 $$...$$（即便未加载 tex 插件也必须保护）
    const inlineMath = mdNoHtml.render("$x = **a：**1 + b$");
    expect(inlineMath).toContain("$x = **a：**1 + b$");
    expect(inlineMath).not.toContain("<strong>");

    const blockMath = mdNoHtml.render("$$x = **a：**1$$");
    expect(blockMath).toContain("$$x = **a：**1$$");
    expect(blockMath).not.toContain("<strong>");

    // 含反引号交叉的 $ 不得误吞后面正文强调
    const codeAndMath = mdNoHtml.render("`$` 且 **提示：**① 正常");
    expect(codeAndMath).toContain("<strong>提示：</strong>①");

    // 6. 密码与 URL 中的 **（不破坏协议与凭据原文，且非标点场景与原生 CommonMark 一致）
    const urlRendered = mdNoHtml.render("https://example.com/**a：**1");
    expect(urlRendered).toContain("https://example.com/**a：**1");
    expect(urlRendered).not.toContain("<strong>");

    const userInfoUrl = mdNoHtml.render("https://user:p**a：**1@example.com/path");
    expect(userInfoUrl).toContain("https://user:p**a：**1@example.com/path");
    expect(userInfoUrl).not.toContain("<strong>");

    const nativeMd = new MarkdownIt({ html: false });
    expect(mdNoHtml.render("pass**word**123")).toBe(nativeMd.render("pass**word**123"));
    expect(mdNoHtml.render("my**secret:123")).not.toContain("<strong>");
    expect(mdNoHtml.render("pass__word__123")).not.toContain("<strong>");
    // 下划线强调不受干扰
    const snakeCase = mdNoHtml.render("foo_bar_baz");
    expect(snakeCase.trim()).toBe("<p>foo_bar_baz</p>");
  });

  it("支持实例级/请求级开关关闭、重复挂载幂等与裸实例自动挂载", () => {
    const mdOff = new MarkdownIt({ html: true }).use(markdownItHtml, {
      policy: { fixCjkEmphasis: false }
    });
    // 未显式传 fixCjkEmphasis 时保留实例默认 false
    const keptOff = renderMarkdownWithHtml("**提示：**①", mdOff);
    expect(keptOff.html).toContain("**提示：**①");
    expect(keptOff.html).not.toContain("<strong>");

    // 请求级覆写为 true 时生效
    const overriddenOn = renderMarkdownWithHtml("**提示：**①", mdOff, {
      policy: { fixCjkEmphasis: true }
    });
    expect(overriddenOn.html).toContain("<strong>提示：</strong>①");

    // env.cjkEmphasis 优先级最高
    expect(mdOff.render("**提示：**①", { cjkEmphasis: true })).toContain(
      "<strong>提示：</strong>①"
    );

    // 重复调用 cjkEmphasisPlugin 仅更新默认开关，不重复注册规则
    cjkEmphasisPlugin(mdOff, { enabled: true });
    expect(mdOff.render("**提示：**①")).toContain("<strong>提示：</strong>①");

    // 裸 MarkdownIt 未事先挂载插件时，renderMarkdownWithHtml 自动幂等挂载
    const bareMd = new MarkdownIt({ html: true });
    const bareRes = renderMarkdownWithHtml("**建议关注优先级：**① 重点人群", bareMd);
    expect(bareRes.html).toContain("<strong>建议关注优先级：</strong>① 重点人群");
  });

  it("大规模重复星号与标点输入保持 O(n) 线性耗时（< 1500ms）", () => {
    const md = new MarkdownIt({ html: true }).use(cjkEmphasisPlugin);
    const largeInput = "**提示：**① ".repeat(10_000); // > 100KB
    const started = performance.now();
    const out = md.render(largeInput);
    const elapsedMs = performance.now() - started;

    expect(out.length).toBeGreaterThan(largeInput.length);
    // 兼顾 CI runner 开启 v8 coverage 时的耗时开销，同时拦截 O(n²) 退化
    expect(elapsedMs).toBeLessThan(1500);
  });
});
