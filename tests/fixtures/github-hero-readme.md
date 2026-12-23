<div align="center">
  <a href="brand/logo/transparent/logo-light-2048.png#gh-light-mode-only">
    <img src="brand/logo/transparent/logo-light-2048.png#gh-light-mode-only" alt="MorphDoc" width="188">
  </a>
  <a href="brand/logo/transparent/logo-dark-2048.png#gh-dark-mode-only">
    <img src="brand/logo/transparent/logo-dark-2048.png#gh-dark-mode-only" alt="MorphDoc" width="188">
  </a>

  # 墨呈 · MorphDoc

  **一稿多式，即写即呈**

  <p align="center">
    <a href="https://example.com/ci"><img src="https://img.shields.io/badge/CI-passing-1f5463" alt="CI"></a>
    <a href="https://example.com/license"><img src="https://img.shields.io/badge/license-Apache--2.0-2c7a7b" alt="License"></a>
  </p>
</div>

<p align="center">
  <img src="docs/assets/screenshots/workbench-light.png#gh-light-mode-only" alt="浅色工作台" width="760">
  <img src="docs/assets/screenshots/workbench-dark.png#gh-dark-mode-only" alt="深色工作台" width="760">
</p>

## 双栏能力对比

<table>
  <tr>
    <td width="50%"><strong>宣纸浅色</strong><br><sub>适合屏幕阅读与印刷校对</sub></td>
    <td width="50%" align="right"><strong>端砚深色</strong><br><sub>适合夜间编写与长时评审</sub></td>
  </tr>
</table>

<details>
<summary>点击展开 <strong>架构说明</strong></summary>
    - 统一 HTML 渲染与分页语义
    - 严格隔离代码围栏与渲染围栏
</details>

```mermaid
flowchart LR
    A["Markdown 输入"] --> B["安全 HTML 清洗"]
    B --> C["输出文档"]
```
