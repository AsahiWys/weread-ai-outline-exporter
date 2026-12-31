# 微信读书 AI 大纲导出（WeRead AI Outline Exporter）

一个极简、零权限、零第三方依赖的 Chrome / Edge 浏览器扩展（Manifest V3）。用于在微信读书网页版阅读页手动一键导出官方 **AI 大纲** 为纯净的 Markdown 文件，方便在阅读前快速扫清全书骨架、阅读中对照层次。

## 核心特性

- **零多余加工的纯净 Markdown**
  - 按接口层级归一化输出，保留 1–3 级标题（`#` / `##` / `###`）。
  - 第 4 级及更深层级自动降级为纯正文段落（去除微信读书页面仅为强调和跳转加上的多余标题层级），通读大纲更清爽。
  - 不附带 YAML Frontmatter、封面、作者/ISBN 等冗余元数据，也不添加页脚标签。
- **规范命名**：导出文件名为 `书名-AI大纲.md`，自动清理 Windows 非法文件名字符及末尾空白/点号。
- **无大纲保护**：若书籍没有 AI 大纲（接口返回空数组、空章节或仅空白文本），仅弹出轻提示，**不会下载空文件**。
- **默认下载行为**：通过标准 `Blob` + `<a download>` 手动触发下载，完全遵循 Chrome / Edge 自身的默认下载设置。
- **零依赖、免打包**：全部源码为可直接审计的原生 JavaScript 与 CSS，无需 Node 构建即可直接加载。
- **SPA 切书隔离与防连点**：按页面路径隔离书籍元信息，防止切书串号；请求过程中自动锁定按钮，避免重复下载。

## 权限与安全边界

| 项目 | 情况 |
| :--- | :--- |
| Manifest 版本 | Manifest V3 |
| `permissions` | `[]`（零额外权限） |
| `host_permissions` | 无 |
| 生效范围 | 仅 `https://weread.qq.com/web/reader/*` |
| 网络请求 | 仅使用当前浏览器同源 Cookie 直连微信读书官方接口（`/web/book/chapterInfos`、`/web/book/outline`） |
| 遥测 / 第三方联网 | 无统计打点、无外部后端、无资源外传 |

## 安装步骤（Chrome / Edge）

1. 下载或克隆本仓库到本地：
   ```bash
   git clone https://github.com/AsahiWys/weread-ai-outline-exporter.git
   ```
2. 打开浏览器扩展管理页面：
   - Chrome：`chrome://extensions/`
   - Edge：`edge://extensions/`
3. 开启 **开发者模式**。
4. 点击 **加载已解压的扩展程序**，选中仓库内的 **`extension`** 文件夹（直接包含 `manifest.json` 的那一层）。
5. 保持该文件夹位置不变（删除或移动会导致扩展失效）。

## 使用方法与 Obsidian 搭配建议

1. 在浏览器中登录 [微信读书网页版](https://weread.qq.com/)，打开任意书籍阅读页。
2. 点击阅读页右侧工具栏的 **「AI大纲」** 按钮：
   - **有 AI 大纲的书**：提示「已开始下载（共 N 条）」，生成 `书名-AI大纲.md`。
   - **没有 AI 大纲的书**：提示「暂无 AI 大纲，未生成文件」，不会产生空白文件。
   - **登录失效或网络异常**：弹出明确错误提示，不会触发下载。
3. **配合 Obsidian 使用**：
   - 在浏览器「设置 → 下载内容」中开启 **下载前询问每个文件的保存位置**，点击导出时直接保存到你的收件箱目录（例如 `<你的 Obsidian Vault>/00_Inbox`）。
   - 打开导出的 `.md` 文件并展开 Obsidian 右侧 **「大纲（Outline）」** 面板，即可边读边对照全书 1–3 级结构，4 级细节自然呈现为正文段落。

## 目录结构

```text
weread-ai-outline-exporter/
├── extension/
│   ├── manifest.json     # MV3 清单（零额外权限）
│   ├── intercept.js      # MAIN world 只读桥接（捕获 bookId / title）
│   ├── outline-core.js   # 核心解析、接口请求、命名与下载逻辑
│   ├── content.js        # 阅读页按钮挂载、切书隔离与状态提示
│   └── content.css       # 按钮与轻提示样式（适配浅色/深色主题）
├── tests/
│   └── outline-core.test.js  # Node 内置测试套件（含清单与外链审计）
├── LICENSE               # MITNC-1.1 许可证
└── README.md
```

## 本地测试

使用 Node.js 内置 `node:test` 运行全部单元测试与安全边界审计（零外部依赖）：

```bash
node --test tests/outline-core.test.js
```

## 注意事项

- 本扩展依赖微信读书网页版当前公开可见的同源接口，如官方后续调整接口结构或鉴权策略，可能需要同步适配。
- 仅用于个人合法阅读整理场景，请遵守相关平台服务条款。

## 作者（Authors）

- **AsahiWys** — 需求设计、真机实测与项目维护
- **Antigravity (Gemineko)** — 方案设计、代码实现、自动化测试与文档撰写

## 协议（License）

本项目采用 [MIT + No Capture License (MITNC-1.1)](LICENSE)（SPDX: `LicenseRef-MITNC-1.1`）。该协议属于源码可用协议（Source-Available License，非 OSI 认证开源协议），对非排除主体保留 MIT 式的自由使用、修改、分发与商用权利；完整条款请以仓库根目录 [LICENSE](LICENSE) 文件为准。
