/**
 * ElementRegistry: ai_id <-> Element 映射。每次 scan_page 重建。
 */
(function initRegistry(globalScope) {
  const NS = (globalScope.__AI_ANWSER__ = globalScope.__AI_ANWSER__ || {});

  const AI_ID_ATTR = 'data-ai-id';

  function createRegistry() {
    let counter = 0;
    const map = new Map(); // ai_id -> WeakRef<Element>

    function reset() {
      counter = 0;
      map.clear();
    }

    function nextId() {
      counter += 1;
      return `a${String(counter).padStart(4, '0')}`;
    }

    function register(element) {
      if (!element || element.nodeType !== 1) return null;
      const existing = element.getAttribute(AI_ID_ATTR);
      if (existing && map.has(existing)) {
        return existing;
      }
      const id = existing && /^a\d{4,}$/.test(existing) ? existing : nextId();
      element.setAttribute(AI_ID_ATTR, id);
      map.set(id, new WeakRef(element));
      return id;
    }

    function resolve(aiId) {
      if (!aiId) return null;
      const ref = map.get(aiId);
      const el = ref?.deref();
      if (el && el.isConnected) return el;
      const found = document.querySelector(`[${AI_ID_ATTR}="${CSS.escape(aiId)}"]`);
      if (found) {
        map.set(aiId, new WeakRef(found));
        return found;
      }
      return null;
    }

    function size() { return map.size; }

    return { reset, register, resolve, size, AI_ID_ATTR };
  }

  NS.registry = createRegistry();
  NS.AI_ID_ATTR = AI_ID_ATTR;
})(globalThis);
