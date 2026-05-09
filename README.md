# AI 答题助手

一个基于 Chrome Extension Manifest V3 的网页自动答题助手。扩展会扫描当前页面的题目和可交互元素，将清洗后的 HTML 交给大模型理解，再通过工具调用自动点击选项、填写输入框、处理弹窗并继续下一题。

> 本项目旨在帮助大家在练习、测验辅助、表单填写、题库自测等场景中减少重复操作。请遵守目标网站规则、考试纪律和相关法律法规，不要用于作弊、刷分或绕过平台限制。

## 功能特点

- HTML-first 页面理解：直接读取清洗后的页面结构，让模型基于真实 DOM 内容作答。
- Agent 自动操作：支持扫描页面、点击、输入、等待页面稳定、滚动查找和结束任务。
- 多模型源支持：内置 MiniMax，兼容 OpenAI Chat Completions 格式的第三方模型服务。
- 变化信号驱动：通过 MutationObserver 判断点击或输入后页面是否发生变化，减少无效重复扫描。
- 弹窗处理：自动识别页面弹窗，并把可点击按钮暴露给模型处理。
- 运行日志：popup 中展示执行过程，并支持导出完整 LLM 对话记录便于调试。
- 防空转机制：检测连续失败、重复调用和页面停滞，必要时提醒模型换策略或强制停止。

## 项目结构

```text
.
├── manifest.json                    # Chrome 扩展清单
├── package.json                     # 项目脚本
├── scripts/
│   └── build-content.js             # content script 打包脚本
└── src/
    ├── background/
    │   ├── agent_loop.js            # Agent 主循环和系统提示词
    │   ├── llm_adapter.js           # MiniMax / OpenAI 兼容接口适配
    │   ├── service_worker.js        # 扩展后台入口
    │   └── tool_definitions.js      # Agent 工具定义
    ├── content/
    │   ├── content.entry.js         # content script 消息入口
    │   ├── content.bundle.js        # 自动生成的 content script bundle
    │   └── modules/                 # 页面扫描、动作执行、弹窗检测等模块
    ├── popup/
    │   ├── popup.html               # 扩展弹窗页面
    │   ├── popup.css                # 弹窗样式
    │   └── popup.js                 # 配置、启动、日志导出逻辑
    └── shared/
        ├── constants.js             # 消息类型、存储键、阈值等常量
        └── logger.js
```

## 安装使用

### 1. 克隆项目

```bash
git clone <your-repo-url>
cd ai_anwser
```

### 2. 构建 content script

当前仓库已经包含 `src/content/content.bundle.js`，如果你修改了 `src/content/modules` 或 `src/content/content.entry.js`，需要重新构建：

```bash
npm run build
```

### 3. 加载 Chrome 扩展

1. 打开 Chrome，访问 `chrome://extensions/`。
2. 打开右上角的“开发者模式”。
3. 点击“加载已解压的扩展程序”。
4. 选择本项目根目录。
5. 浏览器右上角会出现“AI 答题助手”扩展图标。

### 4. 配置模型

点击扩展图标，在“模型配置”中填写：

- 模型源：
  - `MiniMax`：默认接口为 `https://api.minimaxi.com/v1/text/chatcompletion_v2`，默认模型名 `MiniMax-M2`。
  - `OpenAI 兼容`：填写兼容 Chat Completions 的 `Base URL`，例如 `https://api.example.com/v1`。
- 模型名：填写你要使用的模型名称。
- API Key：填写模型服务的 API Key。

保存后可以点击“测试连接”确认配置是否可用。

### 5. 开始答题

1. 打开需要答题的网页。
2. 点击扩展图标。
3. 可选：在“任务目标”里输入更具体的要求，例如：

```text
请完成当前页面所有选择题，遇到不确定的题目先跳过。
```

4. 点击“开始答题”。
5. 在日志区域观察执行过程。
6. 如需中断，点击“停止”。

## 支持的 Agent 工具

扩展会把以下工具暴露给大模型：

- `scan_page`：扫描当前页面，返回清洗后的 HTML、标题、URL 和弹窗摘要。
- `click`：点击指定 `data-ai-id` 元素。
- `type`：向指定输入框、textarea 或 contenteditable 元素输入文本。
- `wait_stable`：等待页面 DOM 稳定，适合页面加载或跳转后使用。
- `scroll_to_find`：在长页面中滚动查找包含指定文本的元素。
- `finish`：任务完成时结束 Agent 流程。

## 开发说明

### 构建规则

Chrome MV3 的 content script 不能直接使用 ES Module，因此项目通过 `scripts/build-content.js` 将多个 content 模块按固定顺序合并为：

```text
src/content/content.bundle.js
```

修改以下文件后请重新执行：

```bash
npm run build
```

### 调试方式

- 在 popup 日志中查看每一步工具调用和执行结果。
- 点击“导出 LLM 对话”可以下载完整模型请求、响应和工具调用记录。
- 在页面 DevTools 中可以通过以下对象手动调试：

```js
window.__AI_ANWSER_DEBUG__.scan()
window.__AI_ANWSER_DEBUG__.click('a0001')
window.__AI_ANWSER_DEBUG__.dialogs()
```

## 权限说明

`manifest.json` 当前申请了：

- `activeTab`：读取和操作当前活动标签页。
- `storage`：保存模型配置、运行日志和 LLM 对话记录。
- `scripting` / `tabs`：与页面和后台脚本通信。
- `<all_urls>`：允许在不同答题网站上注入 content script。

API Key 会保存在浏览器本地的 `chrome.storage.local` 中。请不要在公共电脑或不可信环境中保存个人密钥。

## 注意事项

- 自动答题效果依赖页面结构、题目类型和所选模型能力。
- 对复杂交互、验证码、强防自动化页面或跨域 iframe，可能无法稳定工作。
- 模型可能会答错题，重要场景请人工复核。
- 请勿将本项目用于违反学校、平台、企业或法律规定的场景。

## Roadmap

- 增加更多题型识别策略。
- 支持更细粒度的页面元素可视化调试。
- 增加任务模板和站点级配置。
- 改进跨页面答题和错误恢复能力。
- 增加自动化测试用例。

## License

当前项目尚未声明开源协议。提交 GitHub 前建议根据你的发布目标补充 `LICENSE` 文件，例如 MIT、Apache-2.0 或仅保留个人使用声明。
