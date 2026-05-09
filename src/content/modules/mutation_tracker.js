/**
 * MutationTracker: 跨 action 周期观察 DOM 变化,
 * 用来告诉 agent "这次 click/type 到底让页面长出了什么新东西"。
 *
 * 用法:
 *   tracker.beginWindow()              // 在 click/type 执行前调用
 *   await action()
 *   await tracker.waitStable()
 *   const delta = tracker.endWindow()  // 返回本次窗口内的变化摘要
 */
(function initMutationTracker(globalScope) {
  const NS = (globalScope.__AI_ANWSER__ = globalScope.__AI_ANWSER__ || {});
  const { sleep, truncate } = NS.utils;

  function createTracker() {
    let observer = null;
    let snapshot = null;
    let latestMutationAt = 0;

    function beginWindow() {
      endWindow(); // 防御性清理
      snapshot = {
        addedNodes: [],
        removedCount: 0,
        attrChanges: 0,
        textChanges: 0,
        urlBefore: location.href,
        titleBefore: document.title,
        startAt: Date.now()
      };
      latestMutationAt = Date.now();

      observer = new MutationObserver((mutations) => {
        latestMutationAt = Date.now();
        for (const m of mutations) {
          if (m.type === 'childList') {
            for (const node of m.addedNodes) {
              if (node.nodeType === 1) snapshot.addedNodes.push(node);
            }
            snapshot.removedCount += m.removedNodes.length;
          } else if (m.type === 'attributes') {
            snapshot.attrChanges += 1;
          } else if (m.type === 'characterData') {
            snapshot.textChanges += 1;
          }
        }
      });
      observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
        attributes: true,
        characterData: true
      });
    }

    async function waitStable({ timeoutMs = 3000, idleMs = 300 } = {}) {
      const start = Date.now();
      while (Date.now() - start < timeoutMs) {
        if (Date.now() - latestMutationAt >= idleMs) {
          return { stableReached: true, waitedMs: Date.now() - start };
        }
        await sleep(80);
      }
      return { stableReached: false, waitedMs: Date.now() - start };
    }

    function endWindow() {
      if (!observer) return null;
      observer.disconnect();
      observer = null;
      const snap = snapshot;
      snapshot = null;
      if (!snap) return null;
      return summarize(snap);
    }

    function summarize(snap) {
      const urlChanged = location.href !== snap.urlBefore;
      const titleChanged = document.title !== snap.titleBefore;

      const addedElements = snap.addedNodes.filter((n) => n.isConnected);
      const dialogs = [];
      const addedInteractive = [];
      const textHints = [];

      for (const node of addedElements) {
        try {
          if (isDialogLike(node)) {
            dialogs.push(describeElement(node));
          }
          const buttons = node.querySelectorAll?.('button, a, [role="button"], input[type="submit"], input[type="button"]');
          if (buttons && buttons.length) {
            for (const b of buttons) {
              const text = (b.textContent || b.value || '').trim();
              if (text) addedInteractive.push(truncate(text, 60));
            }
          }
          const text = (node.textContent || '').trim();
          if (text && text.length <= 120) textHints.push(text);
        } catch (_e) { /* ignore */ }
      }

      const significant =
        urlChanged ||
        titleChanged ||
        dialogs.length > 0 ||
        addedInteractive.length > 0 ||
        addedElements.length > 3;

      return {
        dom_changed: addedElements.length > 0 || snap.removedCount > 0 || snap.attrChanges > 5 || snap.textChanges > 0,
        significant_change: significant,
        url_changed: urlChanged,
        title_changed: titleChanged,
        new_dialog: dialogs.length > 0,
        dialogs: dialogs.slice(0, 3),
        added_interactive: Array.from(new Set(addedInteractive)).slice(0, 8),
        added_element_count: addedElements.length,
        removed_count: snap.removedCount,
        text_hint: textHints.slice(0, 3),
        window_ms: Date.now() - snap.startAt
      };
    }

    function isDialogLike(el) {
      if (!el || el.nodeType !== 1) return false;
      if (el.matches?.('[role="dialog"], [role="alertdialog"], [aria-modal="true"]')) return true;
      const cls = (el.getAttribute?.('class') || '').toLowerCase();
      if (/\b(modal|dialog|popup|overlay|mask|confirm|ant-modal|el-dialog|tippy|toast)\b/.test(cls)) return true;
      // 高层级浮层: fixed + 高 z-index
      const style = globalScope.getComputedStyle?.(el);
      if (style && style.position === 'fixed') {
        const z = parseInt(style.zIndex, 10);
        if (!Number.isNaN(z) && z >= 100) return true;
      }
      return false;
    }

    function describeElement(el) {
      const aiId = el.getAttribute?.('data-ai-id') || null;
      const role = el.getAttribute?.('role') || '';
      const cls = truncate(el.getAttribute?.('class') || '', 80);
      const text = truncate((el.textContent || '').trim(), 120);
      const buttons = [];
      const btnEls = el.querySelectorAll?.('button, a, [role="button"], input[type="submit"], input[type="button"]') || [];
      for (const b of btnEls) {
        const t = (b.textContent || b.value || '').trim();
        if (t) buttons.push(truncate(t, 40));
      }
      return {
        ai_id: aiId,
        role,
        class: cls,
        text,
        buttons: buttons.slice(0, 6)
      };
    }

    return { beginWindow, waitStable, endWindow };
  }

  NS.mutationTracker = createTracker();
})(globalThis);
