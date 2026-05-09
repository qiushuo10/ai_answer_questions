/**
 * Agent 工具定义。统一格式,adapter 内部转到具体 LLM 风格 (MiniMax / OpenAI)。
 */
export const AGENT_TOOLS = [
  {
    name: 'scan_page',
    description: '扫描当前页面,返回清洗后的 HTML、标题、URL 以及当前页面上已打开的弹框摘要。每个可交互元素都已打上 data-ai-id,后续点击/填写用这个 id。',
    parameters: {
      type: 'object',
      properties: {
        html_limit: {
          type: 'number',
          description: '返回 HTML 的最大字节数,默认 60KB。'
        }
      },
      required: []
    }
  },
  {
    name: 'click',
    description: '点击指定 data-ai-id 的元素,用于选择选项、点击按钮、关闭弹框等。返回值里会带 dom_changed/new_dialog/added_interactive 等变化信号,请据此判断下一步。',
    parameters: {
      type: 'object',
      properties: {
        ai_id: { type: 'string', description: '目标元素的 data-ai-id,例如 a0012。' }
      },
      required: ['ai_id']
    }
  },
  {
    name: 'type',
    description: '在指定 data-ai-id 的输入框/textarea/contenteditable 中填入文本。',
    parameters: {
      type: 'object',
      properties: {
        ai_id: { type: 'string' },
        text: { type: 'string' }
      },
      required: ['ai_id', 'text']
    }
  },
  {
    name: 'wait_stable',
    description: '等待页面 DOM 稳定 (idle >= 300ms)。适合在异步加载或跳转后使用。返回包含是否有新弹框。',
    parameters: {
      type: 'object',
      properties: {
        timeout_ms: { type: 'number', description: '超时毫秒,默认 3000' }
      },
      required: []
    }
  },
  {
    name: 'scroll_to_find',
    description: '在页面中查找包含指定文本的元素,必要时自动向下(或向上)滚动直到命中或到底。用于长页面或懒加载场景下定位尚未扫描到的目标(例如特定题号、关键字)。命中后目标会被滚到视口中央;成功后通常需要再次调用 scan_page 获取新的 data-ai-id。',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '要查找的文本片段,区分空格但不区分大小写。应尽量唯一,例如题干关键字或"第15题"。' },
        max_steps: { type: 'number', description: '最多滚动次数,默认 15。每步约 85% 视口高度。' },
        direction: { type: 'string', enum: ['down', 'up'], description: '滚动方向,默认 down。' }
      },
      required: ['text']
    }
  },
  {
    name: 'finish',
    description: '所有题目/任务均已完成时调用。summary 用自然语言简要描述做了什么。',
    parameters: {
      type: 'object',
      properties: {
        summary: { type: 'string' }
      },
      required: ['summary']
    }
  }
];
