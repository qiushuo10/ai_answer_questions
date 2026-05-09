/**
 * DialogDetector: 当前 DOM 里有没有开着的浮层/弹框。
 * 给 scan_page 和 post-action 结果用,替代让 agent 在 prompt 里预判所有弹框类型。
 */
(function initDialogDetector(globalScope) {
  const NS = (globalScope.__AI_ANWSER__ = globalScope.__AI_ANWSER__ || {});
  const { truncate, isElementVisible } = NS.utils;
  const registry = NS.registry;

  const DIALOG_SELECTOR = [
    '[role="dialog"]',
    '[role="alertdialog"]',
    '[aria-modal="true"]',
    '.modal.show',
    '.modal.in',
    '.ant-modal-wrap:not([style*="display: none"])',
    '.el-dialog__wrapper:not([style*="display: none"])',
    '.el-message-box__wrapper:not([style*="display: none"])',
    '.layui-layer',
    '.modal-dialog',
    '.van-dialog',
    '.tippy-box'
  ].join(',');

  function scanDialogs() {
    const results = [];
    const seen = new Set();

    const candidates = new Set();
    for (const el of document.querySelectorAll(DIALOG_SELECTOR)) candidates.add(el);

    // 额外: 高 z-index 的 fixed 浮层
    for (const el of document.body?.querySelectorAll?.('*') || []) {
      if (candidates.size > 50) break;
      const style = globalScope.getComputedStyle?.(el);
      if (!style) continue;
      if (style.position !== 'fixed') continue;
      const z = parseInt(style.zIndex, 10);
      if (Number.isNaN(z) || z < 100) continue;
      const rect = el.getBoundingClientRect();
      if (rect.width < 80 || rect.height < 40) continue;
      candidates.add(el);
    }

    for (const el of candidates) {
      if (seen.has(el)) continue;
      seen.add(el);
      if (!isElementVisible(el)) continue;
      // 跳过祖先已经是 dialog 的情况
      const ancestor = el.parentElement?.closest?.(DIALOG_SELECTOR);
      if (ancestor && ancestor !== el) continue;

      const aiId = registry.register(el);
      const buttons = [];
      const btnEls = el.querySelectorAll('button, a, [role="button"], input[type="submit"], input[type="button"]');
      for (const b of btnEls) {
        if (!isElementVisible(b)) continue;
        const bid = registry.register(b);
        const text = truncate((b.textContent || b.value || '').trim(), 40);
        if (!text) continue;
        buttons.push({ ai_id: bid, text });
      }
      results.push({
        ai_id: aiId,
        role: el.getAttribute('role') || '',
        text: truncate((el.textContent || '').trim(), 200),
        buttons: buttons.slice(0, 8)
      });
    }

    return results;
  }

  NS.dialogDetector = { scanDialogs };
})(globalThis);
