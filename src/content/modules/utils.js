/**
 * Shared content-script helpers.
 */
(function initUtils(globalScope) {
  const NS = (globalScope.__AI_ANWSER__ = globalScope.__AI_ANWSER__ || {});

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function truncate(value, maxLength) {
    const text = String(value ?? '');
    if (text.length <= maxLength) return text;
    return `${text.slice(0, maxLength - 1)}…`;
  }

  function isElementVisible(element) {
    if (!element || typeof element.getBoundingClientRect !== 'function') return false;
    const style = globalScope.getComputedStyle?.(element);
    if (style && (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse')) {
      return false;
    }
    const rect = element.getBoundingClientRect();
    if (!rect) return false;
    if (rect.width === 0 && rect.height === 0) return false;
    return true;
  }

  function safeStringify(value) {
    try { return JSON.stringify(value); } catch { return String(value); }
  }

  NS.utils = { sleep, truncate, isElementVisible, safeStringify };
})(globalThis);
