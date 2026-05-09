/**
 * Actions: click / type / wait_stable。
 * 每个 action 在执行前打开 mutation window,执行后返回 DOM 变化信号 + 弹框摘要。
 * Agent 据此判断是否需要再 scan_page。
 */
(function initActions(globalScope) {
  const NS = (globalScope.__AI_ANWSER__ = globalScope.__AI_ANWSER__ || {});
  const { sleep, isElementVisible } = NS.utils;
  const registry = NS.registry;
  const tracker = NS.mutationTracker;
  const dialogDetector = NS.dialogDetector;

  function failure(reason) {
    return { ok: false, error: reason };
  }

  async function withMutationWindow(fn, { waitMs = 800 } = {}) {
    tracker.beginWindow();
    let result;
    try {
      result = await fn();
    } catch (e) {
      tracker.endWindow();
      throw e;
    }
    await tracker.waitStable({ timeoutMs: waitMs, idleMs: 250 });
    const delta = tracker.endWindow() || {};
    // 补一次现场弹框扫描,让 delta 带上当前真实的弹框列表
    const dialogs = dialogDetector.scanDialogs();
    return {
      ...result,
      dom_changed: delta.dom_changed || false,
      significant_change: delta.significant_change || false,
      url_changed: delta.url_changed || false,
      title_changed: delta.title_changed || false,
      new_dialog: delta.new_dialog || dialogs.length > 0,
      dialogs: dialogs.slice(0, 3),
      added_interactive: delta.added_interactive || [],
      added_element_count: delta.added_element_count || 0,
      text_hint: delta.text_hint || []
    };
  }

  async function click({ ai_id }) {
    const el = registry.resolve(ai_id);
    if (!el) return failure(`element ${ai_id} not found`);
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') {
      return failure('element is disabled');
    }
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      return failure('element has zero size');
    }

    return withMutationWindow(async () => {
      const vh = globalScope.innerHeight || document.documentElement.clientHeight;
      const SAFE_TOP = 80;
      const SAFE_BOTTOM = 80;
      const fullyVisible =
        rect.top >= SAFE_TOP &&
        rect.bottom <= vh - SAFE_BOTTOM &&
        rect.height > 0;
      if (!fullyVisible) {
        el.scrollIntoView({ block: 'center', behavior: 'instant' });
        await sleep(40);
      }

      if (el.tagName === 'INPUT' && (el.type === 'radio' || el.type === 'checkbox')) {
        const label = el.id ? document.querySelector(`label[for="${CSS.escape(el.id)}"]`) : null;
        const target = label || el.closest('label') || el;
        dispatchClick(target);
      } else {
        dispatchClick(el);
      }
      return { ok: true };
    });
  }

  function dispatchClick(el) {
    const rect = el.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const opts = { bubbles: true, cancelable: true, view: globalScope, clientX: x, clientY: y, button: 0 };
    try { el.dispatchEvent(new PointerEvent('pointerdown', opts)); } catch (_e) {}
    el.dispatchEvent(new MouseEvent('mousedown', opts));
    try { el.dispatchEvent(new PointerEvent('pointerup', opts)); } catch (_e) {}
    el.dispatchEvent(new MouseEvent('mouseup', opts));
    el.dispatchEvent(new MouseEvent('click', opts));
  }

  async function type({ ai_id, text }) {
    const el = registry.resolve(ai_id);
    if (!el) return failure(`element ${ai_id} not found`);
    if (el.disabled || el.readOnly) return failure('element disabled or readonly');

    return withMutationWindow(async () => {
      el.focus();
      if (el.isContentEditable) {
        try { document.execCommand('selectAll', false); } catch (_e) {}
        try { document.execCommand('insertText', false, String(text)); }
        catch (_e) { el.textContent = String(text); }
      } else {
        const proto = el.tagName === 'TEXTAREA'
          ? globalScope.HTMLTextAreaElement.prototype
          : globalScope.HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, 'value')?.set;
        if (setter) setter.call(el, String(text));
        else el.value = String(text);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
      el.blur();
      return { ok: true };
    });
  }

  async function waitStable({ timeout_ms = 3000 } = {}) {
    tracker.beginWindow();
    const r = await tracker.waitStable({ timeoutMs: timeout_ms, idleMs: 300 });
    const delta = tracker.endWindow() || {};
    const dialogs = dialogDetector.scanDialogs();
    return {
      ok: true,
      stable_reached: r.stableReached,
      waited_ms: r.waitedMs,
      dom_changed: delta.dom_changed || false,
      new_dialog: delta.new_dialog || dialogs.length > 0,
      dialogs: dialogs.slice(0, 3)
    };
  }

  async function scrollToFind({ text, max_steps = 15, direction = 'down' }) {
    const needle = String(text || '').trim();
    if (!needle) return failure('text required');
    const needleLower = needle.toLowerCase();
    const sign = direction === 'up' ? -1 : 1;
    const vh = globalScope.innerHeight || document.documentElement.clientHeight || 600;
    const stepPx = Math.round(vh * 0.85) * sign;

    for (let i = 0; i <= max_steps; i += 1) {
      const match = findVisibleTextMatch(needleLower);
      if (match) {
        const r = match.getBoundingClientRect();
        const SAFE_TOP = 80;
        const SAFE_BOTTOM = 80;
        const fullyVisible =
          r.top >= SAFE_TOP && r.bottom <= vh - SAFE_BOTTOM && r.height > 0;
        if (!fullyVisible) {
          match.scrollIntoView({ block: 'center', behavior: 'instant' });
          await sleep(200);
        }
        return {
          ok: true,
          found: true,
          scrolled_steps: i,
          match_sample: sampleText(match)
        };
      }
      const prevY = globalScope.scrollY;
      globalScope.scrollBy({ top: stepPx, behavior: 'instant' });
      await sleep(250);
      if (globalScope.scrollY === prevY) {
        await sleep(250);
        if (globalScope.scrollY === prevY) {
          return {
            ok: true,
            found: false,
            reason: direction === 'up' ? 'reached_top' : 'reached_bottom',
            scrolled_steps: i
          };
        }
      }
    }
    return { ok: true, found: false, reason: 'max_steps_exceeded', scrolled_steps: max_steps };
  }

  function findVisibleTextMatch(needleLower) {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const v = node.nodeValue;
      if (!v) continue;
      if (!v.toLowerCase().includes(needleLower)) continue;
      let el = node.parentElement;
      while (el && !isElementVisible(el)) el = el.parentElement;
      if (el) return el;
    }
    return null;
  }

  function sampleText(el) {
    const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
    return t.length > 100 ? `${t.slice(0, 100)}…` : t;
  }

  NS.actions = { click, type, waitStable, scrollToFind };
})(globalThis);
