/**
 * HTMLCleaner: 把当前 DOM 清洗成 LLM 友好的 HTML 字符串。
 *
 * 策略:
 *  - 删 <script>(除 JSON 数据块)/<style>/<link>/<meta>/<noscript>/<svg>/<template>/<iframe>
 *  - 删 hidden / 零尺寸元素
 *  - 保留交互元素并注入 data-ai-id (button/a/input/textarea/select/label/[role=button|radio|checkbox|tab|menuitem|option]/[onclick]/[contenteditable])
 *  - 属性走白名单,特别保留 aria-* / data-* (排除常见埋点前缀)
 *  - 文本节点折叠空白 + 单节点截断 300 字符
 *  - 超 HTML_MAX_BYTES 时做尾部截断并附告警
 */
(function initHtmlCleaner(globalScope) {
  const NS = (globalScope.__AI_ANWSER__ = globalScope.__AI_ANWSER__ || {});
  const { isElementVisible, truncate } = NS.utils;
  const registry = NS.registry;

  const DROP_TAGS = new Set([
    'SCRIPT', 'STYLE', 'LINK', 'META', 'NOSCRIPT', 'SVG', 'TEMPLATE',
    'IFRAME', 'CANVAS', 'VIDEO', 'AUDIO', 'PICTURE', 'SOURCE', 'TRACK', 'MAP', 'AREA'
  ]);

  const KEEP_SCRIPT_TYPES = new Set(['application/json', 'application/ld+json']);

  const ATTR_WHITELIST = new Set([
    'id', 'class', 'name', 'type', 'role', 'href', 'alt', 'title',
    'placeholder', 'value', 'checked', 'selected', 'disabled',
    'readonly', 'required', 'for', 'tabindex', 'contenteditable',
    'aria-label', 'aria-labelledby', 'aria-describedby',
    'aria-hidden', 'aria-disabled', 'aria-checked', 'aria-selected',
    'aria-expanded', 'aria-modal', 'aria-live'
  ]);

  const DATA_ATTR_BLOCK_PREFIX = [
    'data-track', 'data-ga', 'data-gtm', 'data-analytics', 'data-sensors',
    'data-hotjar', 'data-clarity', 'data-segment'
  ];

  const INTERACTIVE_SELECTOR = [
    'button', 'a', 'input', 'textarea', 'select', 'label',
    '[role="button"]', '[role="radio"]', '[role="checkbox"]',
    '[role="tab"]', '[role="menuitem"]', '[role="option"]',
    '[role="switch"]', '[role="link"]',
    '[contenteditable="true"]', '[onclick]'
  ].join(',');

  const TEXT_MAX = 300;
  const ATTR_MAX = 200;

  function shouldAssignAiId(el) {
    if (el.matches?.(INTERACTIVE_SELECTOR)) return true;
    // 浮层/弹框容器也给 ai_id,便于 agent 引用
    if (el.matches?.('[role="dialog"], [role="alertdialog"], [aria-modal="true"]')) return true;
    return false;
  }

  function filterAttributes(el) {
    const out = [];
    const attrs = el.attributes;
    for (let i = 0; i < attrs.length; i += 1) {
      const attr = attrs[i];
      const name = attr.name;
      const value = attr.value;
      if (name === 'style') continue;
      if (name.startsWith('on')) continue;

      let keep = false;
      if (name === 'data-ai-id') keep = true;
      else if (ATTR_WHITELIST.has(name)) keep = true;
      else if (name.startsWith('aria-')) keep = true;
      else if (name.startsWith('data-')) {
        const noisy = DATA_ATTR_BLOCK_PREFIX.some((p) => name.startsWith(p));
        keep = !noisy;
      }

      if (!keep) continue;

      if (name === 'class') {
        const classes = value.trim().split(/\s+/).slice(0, 6).join(' ');
        if (classes) out.push(['class', truncate(classes, ATTR_MAX)]);
      } else if (name === 'href' || name === 'src') {
        out.push([name, truncate(value, 120)]);
      } else {
        out.push([name, truncate(value, ATTR_MAX)]);
      }
    }
    return out;
  }

  function escapeAttr(v) {
    return String(v).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  }

  function escapeText(v) {
    return String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function normalizeText(text) {
    return text.replace(/\s+/g, ' ').trim();
  }

  function renderTagOpen(el, attrs) {
    const tag = el.tagName.toLowerCase();
    const attrStr = attrs.map(([k, v]) => (v === '' ? ` ${k}` : ` ${k}="${escapeAttr(v)}"`)).join('');
    return `<${tag}${attrStr}>`;
  }

  function renderTagClose(el) {
    return `</${el.tagName.toLowerCase()}>`;
  }

  const VOID_TAGS = new Set(['AREA', 'BASE', 'BR', 'COL', 'EMBED', 'HR', 'IMG', 'INPUT', 'LINK', 'META', 'PARAM', 'SOURCE', 'TRACK', 'WBR']);

  function cleanNode(node, depth, budget) {
    if (budget.exceeded) return '';

    if (node.nodeType === 3) {
      // text node
      const text = normalizeText(node.nodeValue || '');
      if (!text) return '';
      return escapeText(truncate(text, TEXT_MAX));
    }

    if (node.nodeType === 8) {
      // comment
      return '';
    }

    if (node.nodeType !== 1) return '';

    const el = node;
    const tag = el.tagName;

    if (DROP_TAGS.has(tag)) {
      if (tag === 'SCRIPT') {
        const type = (el.getAttribute('type') || '').toLowerCase();
        if (KEEP_SCRIPT_TYPES.has(type)) {
          const inner = truncate(normalizeText(el.textContent || ''), 4000);
          return `<script type="${escapeAttr(type)}">${escapeText(inner)}</script>`;
        }
      }
      return '';
    }

    if (tag !== 'BODY' && tag !== 'HTML') {
      if (!isElementVisible(el)) return '';
    }

    if (shouldAssignAiId(el)) {
      registry.register(el);
    }

    const attrs = filterAttributes(el);
    const isVoid = VOID_TAGS.has(tag);

    if (isVoid) {
      return renderTagOpen(el, attrs);
    }

    // 递归子节点
    const parts = [renderTagOpen(el, attrs)];
    const children = el.childNodes;
    for (let i = 0; i < children.length; i += 1) {
      if (budget.exceeded) break;
      const piece = cleanNode(children[i], depth + 1, budget);
      if (piece) {
        parts.push(piece);
        budget.used += piece.length;
        if (budget.used > budget.limit) {
          budget.exceeded = true;
          break;
        }
      }
    }
    parts.push(renderTagClose(el));
    return parts.join('');
  }

  /**
   * 清洗当前 DOM -> HTML 字符串。
   * @param {HTMLElement} root
   * @param {number} limit bytes budget
   * @returns {{ html: string, truncated: boolean, registered: number }}
   */
  function cleanDocument(root = document.body, limit = 60 * 1024) {
    if (!root) return { html: '', truncated: false, registered: 0 };
    const before = registry.size();
    const budget = { used: 0, limit, exceeded: false };
    const html = cleanNode(root, 0, budget);
    const registered = registry.size() - before;
    return {
      html: budget.exceeded ? `${html}\n<!-- TRUNCATED: content exceeded ${limit} bytes -->` : html,
      truncated: budget.exceeded,
      registered
    };
  }

  NS.htmlCleaner = { cleanDocument };
})(globalThis);
